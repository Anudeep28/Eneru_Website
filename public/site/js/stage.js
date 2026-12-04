/* ==========================================================================
   Eneru — 3D stage
   One persistent Three.js world, seven rooms along a corridor of camera
   positions on -Z:

     0  Arrival       a transformer stack, tokens arriving and leaving
     1  The Model     12 past projects, 2 unseen ones, a model that can overfit
     2  Capabilities  one crystal, six facets
     3  Sectors       a deep field of digital rain
     4  Stack         eight orbiting technology chips
     5  Process       a pipeline receding into depth
     6  Contact       the portal

   Everything is procedural: BufferGeometry, CanvasTexture, additive point
   glows. No images, no loaders, no post-processing, no build step.

   Public API (window.EneruStage):
     setRoom(i) · jumpToRoom(i, instant) · setFit(t) · setModel(i)
     focusCapability(id|null) · focusStack(id|null) · focusSector(id|null)

   Events (on window):
     eneru:stage-ready · eneru:capability · eneru:stack · eneru:sector

   The canvas is decorative; all readable content lives in the DOM.
   ========================================================================== */
(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     0 · Guards
  ------------------------------------------------------------------------ */
  var T = window.THREE;
  var canvas = document.getElementById('stage');

  function NOOP() {}

  // Safe stubs so the page can call the API before the world exists.
  window.EneruStage = {
    setRoom: NOOP,
    jumpToRoom: NOOP,
    setFit: NOOP,
    setModel: NOOP,
    focusCapability: NOOP,
    focusStack: NOOP,
    focusSector: NOOP
  };

  function noWebGL() {
    if (document.body) document.body.classList.add('no-webgl');
  }

  if (!T || !canvas) { noWebGL(); return; }

  var DATA = window.ENERU_DATA || {};
  var capabilitiesData = DATA.capabilities || [];
  var stacksData = DATA.stacks || [];
  var sectorsData = DATA.sectors || [];
  var processData = DATA.process || [];

  /* ------------------------------------------------------------------------
     1 · Constants, palette, math
  ------------------------------------------------------------------------ */
  var ROOMS = 7;
  var GAP = 72;                       // metres between room origins on -Z
  var COARSE = window.matchMedia('(pointer: coarse)').matches;
  var REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function isMobile() { return window.innerWidth < 760 || COARSE; }

  var C = {
    voidDark: 0x04060f,
    voidMid: 0x070b18,
    voidHigh: 0x0b1226,
    panel: 0x0a0f1f,
    violet: 0x8b5cf6,
    violetSoft: 0xb39bff,
    cyan: 0x22d3ee,
    cyanSoft: 0x7de9ff,
    blue: 0x3b82f6,
    signal: 0xf5b043,
    bone: 0xe9eefc,
    muted: 0x8e9bbd
  };
  var TONE_ORDER = [C.violet, C.cyan, C.blue];
  var FONT = '"Montserrat", "Segoe UI", system-ui, sans-serif';
  var MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function smoothstep(a, b, v) { return smooth((v - a) / (b - a || 1e-6)); }
  function damp(current, target, lambda, dt) {
    return lerp(current, target, 1 - Math.exp(-lambda * dt));
  }
  // In reduced-motion mode every transition resolves instantly.
  function approach(current, target, lambda, dt) {
    return REDUCED ? target : damp(current, target, lambda, dt);
  }
  function pad2(n) {
    n = String(n);
    return n.length < 2 ? '0' + n : n;
  }

  // Small, fast, deterministic RNG (mulberry32).
  function seeded(seed) {
    var s = seed >>> 0;
    return function () {
      s += 0x6D2B79F5;
      s = Math.imul(s ^ (s >>> 15), s | 1);
      s ^= s + Math.imul(s ^ (s >>> 7), s | 61);
      return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
    };
  }

  function colorNum(value, fallback) {
    if (typeof value === 'number' && isFinite(value)) return value;
    if (typeof value === 'string') {
      var s = value.trim().replace(/^#/, '');
      if (/^[0-9a-f]{3}$/i.test(s)) s = s.replace(/(.)/g, '$1$1');
      if (/^[0-9a-f]{6}$/i.test(s)) return parseInt(s, 16);
    }
    return fallback;
  }

  function itemColor(item, index) {
    return colorNum(item && item.tone, TONE_ORDER[index % TONE_ORDER.length]);
  }

  function hexToRgba(hex, alpha) {
    if (typeof hex === 'number') hex = '#' + ('000000' + hex.toString(16)).slice(-6);
    var h = String(hex).replace('#', '');
    var n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }

  /* ------------------------------------------------------------------------
     2 · Canvas texture helpers
  ------------------------------------------------------------------------ */
  var maxAniso = 4;
  var TEX = { glow: null, dot: null };

  function makeCanvas(w, h) {
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    return cv;
  }

  function setSRGB(tex) {
    if ('colorSpace' in tex && T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
    else if ('encoding' in tex && T.sRGBEncoding) tex.encoding = T.sRGBEncoding;
    return tex;
  }

  function texture(w, h, draw, opts) {
    var cv = makeCanvas(w, h);
    var ctx = cv.getContext('2d');
    if (ctx) draw(ctx, w, h);
    var tex = new T.CanvasTexture(cv);
    setSRGB(tex);
    tex.anisotropy = maxAniso;
    if (opts && opts.repeat) {
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(opts.repeat[0], opts.repeat[1]);
    }
    return tex;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    var words = String(text).split(/\s+/);
    var lines = [];
    var line = '';
    for (var i = 0; i < words.length; i++) {
      var candidate = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(candidate).width > maxWidth && line) {
        lines.push(line);
        line = words[i];
        if (lines.length === maxLines - 1) break;
      } else {
        line = candidate;
      }
    }
    if (lines.length < maxLines && line) lines.push(line);
    for (var j = 0; j < lines.length; j++) ctx.fillText(lines[j], x, y + j * lineHeight);
    return lines.length;
  }

  function drawHexagon(ctx, cx, cy, radius, color, lineWidth) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    for (var i = 0; i < 6; i++) {
      var a = Math.PI / 6 + (i / 6) * Math.PI * 2;
      var x = cx + Math.cos(a) * radius;
      var y = cy + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  function makeGlowTexture() {
    return texture(128, 128, function (ctx, w, h) {
      var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.62)');
      g.addColorStop(0.46, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  function makeDotTexture() {
    return texture(64, 64, function (ctx, w, h) {
      var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.32, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.66, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    });
  }

  /* ------------------------------------------------------------------------
     3 · Procedural glyph and plate art
  ------------------------------------------------------------------------ */
  var CAP_GLYPH = {
    'ai-solutions': 'circuit',
    'ai-in-software': 'layers',
    'fine-tuning': 'dial',
    'rag': 'network',
    'chatbots': 'speech',
    'web-engineering': 'browser'
  };
  var CAP_GLYPH_ORDER = ['circuit', 'layers', 'dial', 'network', 'speech', 'browser'];

  var SECTOR_GLYPH = {
    support: 'support',
    sales: 'sales',
    documents: 'documents',
    knowledge: 'knowledge',
    content: 'content',
    product: 'product'
  };
  var SECTOR_GLYPH_ORDER = ['support', 'sales', 'documents', 'knowledge', 'content', 'product'];

  function drawGlyph(ctx, kind, cx, cy, s, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.4, s * 0.022);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = s * 0.1;
    var i, a, x, y, lw;

    if (kind === 'circuit') {
      roundRect(ctx, -s * 0.2, -s * 0.2, s * 0.4, s * 0.4, s * 0.03);
      ctx.stroke();
      ctx.strokeRect(-s * 0.08, -s * 0.08, s * 0.16, s * 0.16);
      for (i = 0; i < 4; i++) {
        a = i * Math.PI / 2;
        var ca = Math.cos(a), sa = Math.sin(a);
        ctx.beginPath();
        ctx.moveTo(ca * s * 0.21, sa * s * 0.21);
        ctx.lineTo(ca * s * 0.34, sa * s * 0.34);
        ctx.lineTo(ca * s * 0.45, sa * s * 0.34);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ca * s * 0.45, sa * s * 0.34, s * 0.022, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(-s * 0.08, 0); ctx.lineTo(s * 0.08, 0);
      ctx.moveTo(0, -s * 0.08); ctx.lineTo(0, s * 0.08);
      ctx.stroke();
    } else if (kind === 'layers') {
      for (i = 0; i < 3; i++) {
        y = s * (0.24 - i * 0.18);
        ctx.beginPath();
        ctx.moveTo(-s * 0.36, y);
        ctx.lineTo(0, y - s * 0.14);
        ctx.lineTo(s * 0.36, y);
        ctx.lineTo(0, y + s * 0.14);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(s * 0.36, s * 0.24, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-s * 0.36, s * 0.06, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'dial') {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      for (i = 0; i < 24; i++) {
        a = (i / 24) * Math.PI * 2;
        var r0 = s * 0.35;
        var r1 = s * (i % 6 === 0 ? 0.44 : 0.39);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
        ctx.stroke();
      }
      lw = ctx.lineWidth;
      ctx.lineWidth = s * 0.05;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.3, -Math.PI * 0.72, -Math.PI * 0.1);
      ctx.stroke();
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(-0.92) * s * 0.25, Math.sin(-0.92) * s * 0.25);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.04, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'network') {
      var nodes = [];
      for (i = 0; i < 6; i++) {
        a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        nodes.push([Math.cos(a) * s * 0.33, Math.sin(a) * s * 0.33]);
      }
      for (i = 0; i < nodes.length; i++) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(nodes[i][0], nodes[i][1]);
        ctx.stroke();
        var next = nodes[(i + 1) % nodes.length];
        ctx.beginPath();
        ctx.moveTo(nodes[i][0], nodes[i][1]);
        ctx.lineTo(next[0], next[1]);
        ctx.stroke();
      }
      for (i = 0; i < nodes.length; i++) {
        ctx.beginPath();
        ctx.arc(nodes[i][0], nodes[i][1], s * 0.035, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.04, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'speech') {
      roundRect(ctx, -s * 0.35, -s * 0.3, s * 0.7, s * 0.46, s * 0.1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.14, s * 0.16);
      ctx.lineTo(-s * 0.2, s * 0.33);
      ctx.lineTo(s * 0.02, s * 0.16);
      ctx.stroke();
      for (i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(-s * 0.14 + i * s * 0.14, -s * 0.07, s * 0.03, 0, Math.PI * 2);
        ctx.fill();
      }
      roundRect(ctx, s * 0.16, -s * 0.42, s * 0.26, s * 0.18, s * 0.06);
      ctx.stroke();
    } else if (kind === 'browser') {
      roundRect(ctx, -s * 0.38, -s * 0.31, s * 0.76, s * 0.62, s * 0.05);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.38, -s * 0.19);
      ctx.lineTo(s * 0.38, -s * 0.19);
      ctx.stroke();
      for (i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(-s * 0.3 + i * s * 0.08, -s * 0.25, s * 0.018, 0, Math.PI * 2);
        ctx.fill();
      }
      lw = ctx.lineWidth;
      ctx.lineWidth = Math.max(1.2, s * 0.014);
      for (i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.26, s * (-0.05 + i * 0.11));
        ctx.lineTo(s * (i === 2 ? 0.1 : 0.26), s * (-0.05 + i * 0.11));
        ctx.stroke();
      }
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(s * 0.1, 0.07 * s); ctx.lineTo(s * 0.16, 0.13 * s); ctx.lineTo(s * 0.1, 0.19 * s);
      ctx.moveTo(s * 0.24, 0.07 * s); ctx.lineTo(s * 0.18, 0.13 * s); ctx.lineTo(s * 0.24, 0.19 * s);
      ctx.stroke();
    } else if (kind === 'support') {
      ctx.beginPath();
      ctx.arc(0, s * 0.04, s * 0.28, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.28, s * 0.04);
      ctx.lineTo(-s * 0.28, s * 0.2);
      ctx.moveTo(s * 0.28, s * 0.04);
      ctx.lineTo(s * 0.28, s * 0.2);
      ctx.stroke();
      roundRect(ctx, -s * 0.36, s * 0.16, s * 0.16, s * 0.24, s * 0.05);
      ctx.stroke();
      roundRect(ctx, s * 0.2, s * 0.16, s * 0.16, s * 0.24, s * 0.05);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.2, s * 0.4);
      ctx.quadraticCurveTo(0, s * 0.34, s * 0.08, s * 0.24);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 0.09, s * 0.22, s * 0.025, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'sales') {
      var bars = [0.16, 0.3, 0.44, 0.6];
      for (i = 0; i < bars.length; i++) {
        x = -s * 0.33 + i * s * 0.22;
        y = s * 0.36 - bars[i] * s;
        roundRect(ctx, x, y, s * 0.13, bars[i] * s, s * 0.02);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-s * 0.36, s * 0.06);
      ctx.lineTo(-s * 0.13, -s * 0.12);
      ctx.lineTo(s * 0.08, s * 0.01);
      ctx.lineTo(s * 0.37, -s * 0.34);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.22, -s * 0.34); ctx.lineTo(s * 0.37, -s * 0.34); ctx.lineTo(s * 0.37, -s * 0.19);
      ctx.stroke();
    } else if (kind === 'documents') {
      roundRect(ctx, -s * 0.28, -s * 0.34, s * 0.46, s * 0.6, s * 0.04);
      ctx.stroke();
      roundRect(ctx, -s * 0.16, -s * 0.24, s * 0.46, s * 0.6, s * 0.04);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(s * 0.08, -s * 0.24); ctx.lineTo(s * 0.18, -s * 0.24); ctx.lineTo(s * 0.18, -s * 0.14);
      ctx.stroke();
      lw = ctx.lineWidth;
      ctx.lineWidth = Math.max(1.2, s * 0.014);
      for (i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.08, s * (-0.06 + i * 0.09));
        ctx.lineTo(s * (0.16 + (i % 2) * 0.05), s * (-0.06 + i * 0.09));
        ctx.stroke();
      }
      ctx.lineWidth = lw;
    } else if (kind === 'knowledge') {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.1);
      ctx.bezierCurveTo(-s * 0.14, -s * 0.26, -s * 0.36, -s * 0.24, -s * 0.38, -s * 0.06);
      ctx.lineTo(-s * 0.38, s * 0.3);
      ctx.bezierCurveTo(-s * 0.2, s * 0.18, -s * 0.06, s * 0.26, 0, s * 0.34);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.1);
      ctx.bezierCurveTo(s * 0.14, -s * 0.26, s * 0.36, -s * 0.24, s * 0.38, -s * 0.06);
      ctx.lineTo(s * 0.38, s * 0.3);
      ctx.bezierCurveTo(s * 0.2, s * 0.18, s * 0.06, s * 0.26, 0, s * 0.34);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.1); ctx.lineTo(0, s * 0.34);
      ctx.stroke();
      for (i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(s * (-0.24 + i * 0.1), s * (-0.34 - i * 0.02), s * 0.026, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(s * (-0.24 + i * 0.1), s * (-0.32 - i * 0.02));
        ctx.lineTo(s * (-0.06 + i * 0.05), s * (-0.1 + i * 0.04));
        ctx.stroke();
      }
    } else if (kind === 'content') {
      roundRect(ctx, -s * 0.36, -s * 0.28, s * 0.72, s * 0.56, s * 0.06);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.07, -s * 0.13);
      ctx.lineTo(s * 0.18, 0);
      ctx.lineTo(-s * 0.07, s * 0.13);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-s * 0.26, s * 0.4); ctx.lineTo(-s * 0.06, s * 0.4);
      ctx.moveTo(s * 0.06, s * 0.4); ctx.lineTo(s * 0.26, s * 0.4);
      ctx.stroke();
    } else if (kind === 'product') {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.34);
      ctx.lineTo(s * 0.34, -s * 0.17);
      ctx.lineTo(s * 0.34, s * 0.17);
      ctx.lineTo(0, s * 0.34);
      ctx.lineTo(-s * 0.34, s * 0.17);
      ctx.lineTo(-s * 0.34, -s * 0.17);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.34, -s * 0.17); ctx.lineTo(0, 0); ctx.lineTo(s * 0.34, -s * 0.17);
      ctx.moveTo(0, 0); ctx.lineTo(0, s * 0.34);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(s * 0.34, s * 0.17, s * 0.028, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // generic: a quiet instrument mark
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.18, 0); ctx.lineTo(s * 0.18, 0);
      ctx.moveTo(0, -s * 0.18); ctx.lineTo(0, s * 0.18);
      ctx.stroke();
    }
    ctx.restore();
  }

  function capabilityFaceTexture(cap, index) {
    var tone = itemColor(cap, index);
    var kind = CAP_GLYPH[cap && cap.id] || CAP_GLYPH_ORDER[index % CAP_GLYPH_ORDER.length];
    var shortName = (cap && (cap.short || cap.name)) || 'Capability';
    var num = (cap && cap.num) ? String(cap.num) : pad2(index + 1);
    return texture(512, 512, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      // corner ticks
      ctx.strokeStyle = hexToRgba(tone, 0.3);
      ctx.lineWidth = 2;
      var t = 24, l = 44;
      var corners = [[t, t, 1, 1], [w - t, t, -1, 1], [t, h - t, 1, -1], [w - t, h - t, -1, -1]];
      for (var i = 0; i < corners.length; i++) {
        var c = corners[i];
        ctx.beginPath();
        ctx.moveTo(c[0] + c[2] * l, c[1]);
        ctx.lineTo(c[0], c[1]);
        ctx.lineTo(c[0], c[1] + c[3] * l);
        ctx.stroke();
      }
      drawHexagon(ctx, 256, 224, 202, hexToRgba(tone, 0.15), 2);
      drawGlyph(ctx, kind, 256, 228, 276, hexToRgba(tone, 0.95));

      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = hexToRgba(tone, 0.9);
      ctx.font = '500 36px ' + MONO;
      ctx.fillText(num, 256, 408);

      ctx.strokeStyle = 'rgba(233,238,252,0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(126, 424); ctx.lineTo(386, 424); ctx.stroke();

      ctx.fillStyle = 'rgba(233,238,252,0.9)';
      ctx.font = '600 34px ' + FONT;
      ctx.fillText(String(shortName).toUpperCase().slice(0, 22), 256, 470);
    });
  }

  function sectorGlyphTexture(sector, index) {
    var tone = itemColor(sector, index);
    var kind = SECTOR_GLYPH[sector && sector.id] || SECTOR_GLYPH_ORDER[index % SECTOR_GLYPH_ORDER.length];
    return texture(256, 256, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      drawGlyph(ctx, kind, 128, 128, 150, hexToRgba(tone, 0.95));
      ctx.strokeStyle = hexToRgba(tone, 0.35);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(128, 128, 106, -0.6, 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(128, 128, 106, Math.PI - 0.6, Math.PI + 0.6);
      ctx.stroke();
    });
  }

  function sectorNameTexture(sector, index) {
    var tone = itemColor(sector, index);
    var label = (sector && (sector.name || sector.id)) || ('Sector ' + pad2(index + 1));
    return texture(512, 128, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(233,238,252,0.92)';
      ctx.font = '600 60px ' + FONT;
      ctx.fillText(String(label).toUpperCase().slice(0, 18), 256, 56);
      ctx.fillStyle = hexToRgba(tone, 0.85);
      ctx.fillRect(232, 96, 48, 3);
    });
  }

  function stackChipTexture(stack, index) {
    var tone = itemColor(stack, index);
    var code = (stack && (stack.code || stack.id)) || ('STACK-' + pad2(index + 1));
    var name = (stack && (stack.name || stack.body)) || 'Stack';
    code = String(code).toUpperCase().slice(0, 16);
    name = String(name).slice(0, 34);
    return texture(512, 256, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      roundRect(ctx, 7, 7, w - 14, h - 14, 26);
      ctx.strokeStyle = hexToRgba(tone, 0.5);
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = hexToRgba(tone, 0.85);
      ctx.fillRect(32, 54, 7, h - 108);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(233,238,252,0.95)';
      var codeSize = 76;
      ctx.font = '600 ' + codeSize + 'px ' + MONO;
      while (ctx.measureText(code).width > 402 && codeSize > 38) {
        codeSize -= 2;
        ctx.font = '600 ' + codeSize + 'px ' + MONO;
      }
      ctx.fillText(code, 64, 106);

      ctx.fillStyle = 'rgba(142,155,189,0.95)';
      ctx.font = '500 28px ' + FONT;
      ctx.fillText(name, 64, 176);

      ctx.fillStyle = hexToRgba(tone, 0.75);
      for (var i = 0; i < 4; i++) ctx.fillRect(w - 78 + i * 12, 50, 4, 18);
      ctx.beginPath();
      ctx.arc(w - 54, 196, 7, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(tone, 0.9);
      ctx.fill();
    });
  }

  function processPlateTexture(item, index) {
    var num = (item && item.num) ? String(item.num) : pad2(index + 1);
    return texture(256, 128, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(233,238,252,0.94)';
      ctx.font = '500 58px ' + MONO;
      ctx.fillText(num, 24, 56);
      ctx.fillStyle = 'rgba(34,211,238,0.9)';
      ctx.fillRect(24, 92, 58, 3);
      ctx.fillStyle = 'rgba(142,155,189,0.8)';
      ctx.fillRect(96, 91, 118, 2);
    });
  }

  /* ------------------------------------------------------------------------
     4 · Small object helpers
  ------------------------------------------------------------------------ */
  function glowSprite(color, size, opacity) {
    var mat = new T.SpriteMaterial({
      map: TEX.glow,
      color: color,
      transparent: true,
      opacity: opacity,
      depthWrite: false,
      blending: T.AdditiveBlending
    });
    var sprite = new T.Sprite(mat);
    sprite.scale.set(size, size, 1);
    sprite.renderOrder = 3;
    return sprite;
  }

  function hexRingMesh(radius, tube, color, opacity) {
    var geo = new T.TorusGeometry(radius, tube, 4, 6);
    var mat = new T.MeshBasicMaterial({
      color: color, transparent: true, opacity: opacity, depthWrite: false
    });
    return new T.Mesh(geo, mat);
  }

  function edgeLines(geo, color, opacity) {
    return new T.LineSegments(
      new T.EdgesGeometry(geo),
      new T.LineBasicMaterial({ color: color, transparent: true, opacity: opacity, depthWrite: false })
    );
  }

  function uniqueVertices(geo) {
    var arr = geo.attributes.position.array;
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i += 3) {
      var key = Math.round(arr[i] * 100) + '_' + Math.round(arr[i + 1] * 100) + '_' + Math.round(arr[i + 2] * 100);
      if (!seen[key]) {
        seen[key] = 1;
        out.push(new T.Vector3(arr[i], arr[i + 1], arr[i + 2]));
      }
    }
    return out;
  }

  function roundedRectShape(w, h, r) {
    var shape = new T.Shape();
    var x = -w / 2, y = -h / 2;
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    return shape;
  }

  function pointsMaterial(size, opacity) {
    return new T.PointsMaterial({
      size: size,
      map: TEX.dot,
      transparent: true,
      opacity: opacity,
      depthWrite: false,
      blending: T.AdditiveBlending,
      sizeAttenuation: true
    });
  }

  function cloudPositions(count, radius, rnd) {
    var arr = new Float32Array(count * 3);
    for (var i = 0; i < count; i++) {
      var theta = rnd() * Math.PI * 2;
      var phi = Math.acos(2 * rnd() - 1);
      var r = radius * Math.cbrt(rnd());
      arr[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      arr[i * 3 + 1] = Math.cos(phi) * r;
      arr[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    return arr;
  }

  // Curve.getPointAt() is only defined for u in [0, 1]; outside that range
  // three reads a point that does not exist and throws deep inside the call
  // (CatmullRomCurve3 -> getPoint -> undefined.x). Wrap the phase instead of
  // trusting the caller, and never let a bad sample escape a frame.
  function sampleCurve(curve, u, target) {
    if (!curve || !target) return target;
    u = Number(u);
    if (!isFinite(u)) u = 0;
    u = u - Math.floor(u);              // any real number -> [0, 1)
    if (u < 0 || u >= 1) u = 0;
    if (u > 1 - 1e-6) u = 1 - 1e-6;
    try {
      curve.getPointAt(u, target);
    } catch (err) {
      // keep the previous point; the next frame simply retries
    }
    return target;
  }

  /* ------------------------------------------------------------------------
     5 · State and public API (defined before the world so calls can queue)
  ------------------------------------------------------------------------ */
  var state = {
    p: 0, pTarget: 0,
    fit: 0.5, fitTarget: 0.5,
    focusCapability: null,
    focusStack: null,
    focusSector: null,
    hover: null,
    dragX: 0, dragY: 0, tDragX: 0, tDragY: 0,
    pointerNX: 0, pointerNY: 0,
    dragging: false, moved: 0
  };

  var api = {
    setRoom: function (index) {
      var i = Math.round(Number(index));
      if (!isFinite(i)) return;
      state.pTarget = clamp(i, 0, ROOMS - 1);
      if (REDUCED) { state.p = state.pTarget; scheduleStatic(); }
    },
    jumpToRoom: function (index, instant) {
      var i = Math.round(Number(index));
      if (!isFinite(i)) return;
      state.pTarget = clamp(i, 0, ROOMS - 1);
      if (instant) state.p = state.pTarget;
      if (REDUCED) { state.p = state.pTarget; scheduleStatic(); }
    },
    setFit: function (value) {
      var v = Number(value);
      if (!isFinite(v)) return;
      state.fitTarget = clamp(v, 0, 1);
      if (REDUCED) { state.fit = state.fitTarget; scheduleStatic(); }
    },
    // 0 = flat average (fit 0) · 1 = smooth line-item fit (fit 0.5) ·
    // 2 = memorised history (fit 1). It only steers the existing fit morph,
    // so setFit() keeps owning the slider and both animate the same way.
    setModel: function (index) {
      var i = Math.round(Number(index));
      if (!isFinite(i)) return;
      api.setFit(i <= 0 ? 0 : (i >= 2 ? 1 : 0.5));
    },
    focusCapability: function (id) {
      state.focusCapability = id || null;
      if (REDUCED) scheduleStatic();
    },
    focusStack: function (id) {
      state.focusStack = id || null;
      if (REDUCED) scheduleStatic();
    },
    focusSector: function (id) {
      state.focusSector = id || null;
      if (REDUCED) scheduleStatic();
    }
  };

  /* ------------------------------------------------------------------------
     6 · Room builders
  ------------------------------------------------------------------------ */

  /* --- 6.0 Arrival · the transformer ----------------------------------- */
  // A lit transformer instrument: three glass plates and a thin output bar
  // with luminous cyan→violet→amber edges, a data spine on the right with
  // travelling pulses, token capsules with short trails, and five arcs.
  // Tokens arrive from the lower left, queue at the input row, rise through
  // the plates changing colour, and leave the top as the next token.
  // Every motion is a function of a fractional cycle, so the loop has no seam.
  var TOKEN_GLYPHS = ['e', 't', 'a', 's', '0', '3', '7', '9'];

  function arrivalTokenTexture(glyph) {
    return texture(128, 128, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);

      // soft halo around the capsule
      var halo = ctx.createRadialGradient(w / 2, 52, 3, w / 2, 52, 62);
      halo.addColorStop(0, 'rgba(255,255,255,0.22)');
      halo.addColorStop(0.38, 'rgba(255,255,255,0.1)');
      halo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);

      // short vertical trail below the capsule
      var tail = ctx.createLinearGradient(0, 84, 0, 126);
      tail.addColorStop(0, 'rgba(255,255,255,0.5)');
      tail.addColorStop(0.55, 'rgba(255,255,255,0.16)');
      tail.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.strokeStyle = tail;
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(w / 2, 82);
      ctx.lineTo(w / 2, 124);
      ctx.stroke();

      // capsule body and luminous rim
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      roundRect(ctx, 23, 23, 82, 64, 18);
      ctx.fill();
      ctx.save();
      ctx.shadowColor = 'rgba(255,255,255,0.95)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = 'rgba(255,255,255,0.98)';
      ctx.lineWidth = 3.5;
      roundRect(ctx, 23, 23, 82, 64, 18);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.2;
      roundRect(ctx, 29, 29, 70, 52, 14);
      ctx.stroke();

      // token glyph
      ctx.save();
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = 9;
      ctx.fillStyle = 'rgba(255,255,255,1)';
      ctx.font = '600 44px ' + MONO;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(glyph, w / 2, 56);
      ctx.restore();
    });
  }

  function arrivalPlateTexture(label, kind, index, css) {
    var thin = kind === 'output';
    return texture(512, thin ? 80 : 160, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);

      // faint glass tint; the dark fill behind this supplies the body
      ctx.fillStyle = hexToRgba(css, 0.05);
      roundRect(ctx, 2, 2, w - 4, h - 4, 12);
      ctx.fill();

      // quiet colour grid
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexToRgba(css, 0.1);
      for (var gx = 24; gx < w - 10; gx += 20) {
        ctx.beginPath();
        ctx.moveTo(gx, 12);
        ctx.lineTo(gx, h - 12);
        ctx.stroke();
      }
      ctx.strokeStyle = hexToRgba(css, 0.06);
      for (var gy = 22; gy < h - 10; gy += 20) {
        ctx.beginPath();
        ctx.moveTo(12, gy);
        ctx.lineTo(w - 12, gy);
        ctx.stroke();
      }

      // sub-block art, right of the label column
      if (kind === 'attention') {
        for (var head = 0; head < 4; head++) {
          var hx = 182 + head * 78;
          ctx.strokeStyle = hexToRgba(css, 0.5);
          ctx.lineWidth = 1.6;
          roundRect(ctx, hx, 48, 66, 74, 9);
          ctx.stroke();
          for (var dot = 0; dot < 3; dot++) {
            ctx.fillStyle = 'rgba(255,255,255,' + (0.55 - dot * 0.12) + ')';
            ctx.beginPath();
            ctx.arc(hx + 16 + dot * 17, 68, 2.8, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.strokeStyle = hexToRgba(css, 0.22);
          ctx.beginPath();
          ctx.moveTo(hx + 10, 100);
          ctx.lineTo(hx + 56, 84);
          ctx.moveTo(hx + 10, 108);
          ctx.lineTo(hx + 56, 100);
          ctx.stroke();
        }
      } else if (kind === 'mlp') {
        for (var bar = 0; bar < 4; bar++) {
          ctx.fillStyle = 'rgba(255,255,255,' + (0.14 + bar * 0.07) + ')';
          ctx.fillRect(182, 54 + bar * 18, 306, 7);
        }
        ctx.strokeStyle = hexToRgba(css, 0.4);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(182, 130);
        ctx.lineTo(488, 130);
        ctx.stroke();
      } else if (kind === 'output') {
        // output projection row with an exit arrow
        for (var oc = 0; oc < 8; oc++) {
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.3 + oc * 0.04) + ')';
          ctx.lineWidth = 1.4;
          roundRect(ctx, 182 + oc * 36, 24, 26, 32, 5);
          ctx.stroke();
          ctx.fillStyle = hexToRgba(css, 0.55);
          ctx.fillRect(190 + oc * 36, 38, 10, 2.4);
        }
        ctx.strokeStyle = hexToRgba(css, 0.75);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(478, 40);
        ctx.lineTo(496, 40);
        ctx.moveTo(489, 32);
        ctx.lineTo(497, 40);
        ctx.lineTo(489, 48);
        ctx.stroke();
      } else {
        for (var cell = 0; cell < 8; cell++) {
          ctx.strokeStyle = hexToRgba(css, 0.28 + cell * 0.025);
          ctx.lineWidth = 1.4;
          roundRect(ctx, 182 + cell * 39, 54, 31, 66, 6);
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.34)';
          ctx.fillRect(190 + cell * 39, 84, 15, 2.4);
        }
      }

      // luminous edge
      ctx.save();
      ctx.shadowColor = hexToRgba(css, 0.85);
      ctx.shadowBlur = 14;
      ctx.strokeStyle = hexToRgba(css, 0.95);
      ctx.lineWidth = 3.2;
      roundRect(ctx, 4, 4, w - 8, h - 8, 10);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = hexToRgba(css, 0.3);
      ctx.lineWidth = 1;
      roundRect(ctx, 10, 10, w - 20, h - 20, 7);
      ctx.stroke();

      // left edge column: index + bright label
      ctx.fillStyle = hexToRgba(css, 0.95);
      ctx.fillRect(16, thin ? 14 : 26, 3, thin ? h - 28 : h - 52);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + (thin ? 13 : 17) + 'px ' + MONO;
      ctx.fillStyle = hexToRgba(css, 0.95);
      ctx.fillText('0' + (index + 1), thin ? 27 : 30, thin ? 20 : 47);
      ctx.save();
      ctx.shadowColor = hexToRgba(css, 0.7);
      ctx.shadowBlur = 8;
      var labelFont = '600 ' + (thin ? 26 : 27) + 'px ' + MONO;
      ctx.font = labelFont;
      ctx.fillStyle = 'rgba(242,247,255,0.97)';
      ctx.fillText(label, thin ? 27 : 30, thin ? 50 : 86);
      ctx.restore();
      ctx.font = labelFont;
      ctx.fillStyle = hexToRgba(css, 0.7);
      ctx.fillRect(thin ? 27 : 30, thin ? 66 : 104,
        Math.min(thin ? 112 : 150, ctx.measureText(label).width), thin ? 2 : 2.4);
    });
  }

  function arrivalSpineTexture(ticks) {
    return texture(64, 1024, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      var line = ctx.createLinearGradient(0, h, 0, 0);
      line.addColorStop(0, 'rgba(125,233,255,0.98)');
      line.addColorStop(0.5, 'rgba(179,155,255,0.9)');
      line.addColorStop(1, 'rgba(245,176,67,0.98)');
      ctx.save();
      ctx.strokeStyle = line;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(150,200,255,0.85)';
      ctx.shadowBlur = 9;
      ctx.beginPath();
      ctx.moveTo(w / 2, 14);
      ctx.lineTo(w / 2, h - 14);
      ctx.stroke();
      ctx.restore();

      // ticks where the plates meet the spine
      for (var i = 0; i < ticks.length; i++) {
        var ty = Math.round(ticks[i] * (h - 1));
        ctx.fillStyle = 'rgba(242,247,255,0.95)';
        ctx.fillRect(w / 2 - 13, ty - 1.5, 26, 3);
        ctx.fillStyle = 'rgba(242,247,255,0.45)';
        ctx.fillRect(w / 2 - 19, ty - 5.5, 3, 11);
      }
      // end caps
      ctx.fillStyle = 'rgba(242,247,255,0.9)';
      ctx.fillRect(w / 2 - 9, 16, 18, 3);
      ctx.fillRect(w / 2 - 9, h - 19, 18, 3);
    });
  }

  function buildArrival() {
    var g = new T.Group();
    var mobile = isMobile();
    var rnd = seeded(11);

    var rig = new T.Group();
    // Subject band: ~x 51..90% and y 12..79% of a 1440×900 frame. The hero
    // copy stops at ~50%; the chapter rail starts at ~93%.
    rig.position.set(4.74, 3.40, -4.0);
    rig.rotation.y = -0.32;
    rig.scale.setScalar(mobile ? 1.12 : 1.5);
    g.add(rig);

    // -- ambient depth (kept from the old core) --------------------------
    var backViolet = glowSprite(C.violet, 9.5, 0.14);
    backViolet.position.set(-2.2, 0.5, -3.0);
    backViolet.renderOrder = 1;
    rig.add(backViolet);

    var backCyan = glowSprite(C.cyan, 5.5, 0.12);
    backCyan.position.set(0.8, 0.2, -1.9);
    backCyan.renderOrder = 1;
    rig.add(backCyan);

    var moteCount = mobile ? 70 : 150;
    var moteGeo = new T.BufferGeometry();
    moteGeo.setAttribute('position', new T.BufferAttribute(cloudPositions(moteCount, 3.8, rnd), 3));
    var moteMat = pointsMaterial(0.05, 0.32);
    moteMat.color = new T.Color(C.cyanSoft);
    var motes = new T.Points(moteGeo, moteMat);
    motes.renderOrder = 5;
    rig.add(motes);

    // -- three glass plates plus a thin output bar ------------------------
    var SLAB_W = 4.6;
    var SLAB_T = 0.18;
    var SLAB_CFG = [
      { label: 'INPUT', kind: 'input', h: 1.3, y: -1.7, z: 0.85, x: 0.08, yaw: 0.05, edge: C.cyanSoft, css: '#7de9ff', phase: 0.0, thin: false },
      { label: 'ATTENTION', kind: 'attention', h: 1.36, y: 0.05, z: 0.0, x: -0.12, yaw: 0.0, edge: C.violetSoft, css: '#b39bff', phase: 1.7, thin: false },
      { label: 'MLP', kind: 'mlp', h: 1.3, y: 1.8, z: -0.75, x: 0.08, yaw: -0.05, edge: C.signal, css: '#f5b043', phase: 3.1, thin: false },
      { label: 'OUTPUT', kind: 'output', h: 0.44, y: 2.7, z: -1.05, x: 0.06, yaw: -0.09, edge: C.signal, css: '#f5b043', phase: 4.2, thin: true }
    ];
    var slabs = [];
    for (var si = 0; si < SLAB_CFG.length; si++) {
      var def = SLAB_CFG[si];
      var slabH = def.h;
      var slabT = def.thin ? 0.12 : SLAB_T;
      var boxGeo = new T.BoxGeometry(SLAB_W, slabH, slabT);
      var gridGeo = new T.PlaneGeometry(SLAB_W * 0.99, slabH * 0.94);
      var slabRoot = new T.Group();
      slabRoot.position.set(def.x, def.y, def.z);
      slabRoot.rotation.set(-0.06, def.yaw, 0);
      rig.add(slabRoot);

      var fillMat = new T.MeshBasicMaterial({
        color: 0x050b16,
        transparent: true,
        opacity: 0.6,
        depthWrite: false
      });
      var fill = new T.Mesh(boxGeo, fillMat);
      fill.renderOrder = 1;
      slabRoot.add(fill);

      var edges = edgeLines(boxGeo, def.edge, 0.7);
      edges.renderOrder = 2;
      slabRoot.add(edges);

      var gridMat = new T.MeshBasicMaterial({
        map: arrivalPlateTexture(def.label, def.kind, si, def.css),
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide
      });
      var grid = new T.Mesh(gridGeo, gridMat);
      grid.position.z = slabT / 2 + 0.006;
      grid.renderOrder = 2;
      slabRoot.add(grid);

      slabs.push({
        gridMat: gridMat,
        edgeMat: edges.material,
        fillMat: fillMat,
        phase: def.phase
      });
    }

    // -- input row: lane ticks and a cool pool of light --------------------
    var QUEUE_Y = -2.35;
    var QUEUE_Z = 1.18;
    var laneCount = mobile ? 6 : 8;
    var laneX = [];
    for (var li = 0; li < laneCount; li++) {
      laneX.push(-1.85 + (3.7 * li) / (laneCount - 1));
    }
    var rowPoints = [
      new T.Vector3(-2.24, QUEUE_Y - 0.3, QUEUE_Z - 0.16),
      new T.Vector3(2.24, QUEUE_Y - 0.3, QUEUE_Z - 0.16)
    ];
    for (var ti = 0; ti < laneX.length; ti++) {
      rowPoints.push(
        new T.Vector3(laneX[ti], QUEUE_Y - 0.3, QUEUE_Z - 0.16),
        new T.Vector3(laneX[ti], QUEUE_Y - 0.19, QUEUE_Z - 0.16)
      );
    }
    var rowGeo = new T.BufferGeometry().setFromPoints(rowPoints);
    var rowMat = new T.LineBasicMaterial({
      color: C.cyanSoft, transparent: true, opacity: 0.34, depthWrite: false
    });
    var row = new T.LineSegments(rowGeo, rowMat);
    row.renderOrder = 2;
    rig.add(row);

    var pool = glowSprite(C.cyan, 3.0, 0.14);
    pool.position.set(0, QUEUE_Y + 0.05, QUEUE_Z + 0.05);
    pool.renderOrder = 1;
    rig.add(pool);

    // -- data spine on the right with travelling pulses -------------------
    var SPINE_X = 2.52;
    var SPINE_BOTTOM = -2.55;
    var SPINE_TOP = 2.9;
    var spineTicks = [];
    for (var st = 0; st < SLAB_CFG.length; st++) {
      spineTicks.push((SPINE_TOP - SLAB_CFG[st].y) / (SPINE_TOP - SPINE_BOTTOM));
    }
    var spineMat = new T.MeshBasicMaterial({
      map: arrivalSpineTexture(spineTicks),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide
    });
    var spine = new T.Mesh(new T.PlaneGeometry(0.16, SPINE_TOP - SPINE_BOTTOM), spineMat);
    spine.position.set(SPINE_X, (SPINE_TOP + SPINE_BOTTOM) / 2, -0.95);
    spine.renderOrder = 2;
    rig.add(spine);

    var spinePulses = [];
    var pulseCount = 4;
    for (var pi = 0; pi < pulseCount; pi++) {
      var pulseSprite = glowSprite(C.cyanSoft, 0.28, 0.85);
      pulseSprite.position.set(SPINE_X, SPINE_BOTTOM, -0.89);
      pulseSprite.renderOrder = 3;
      rig.add(pulseSprite);
      spinePulses.push({ sprite: pulseSprite, u: pi / pulseCount });
    }

    // -- tokens -----------------------------------------------------------
    var ARRIVE = 0.22;
    var QUEUE_END = 0.37;
    var RISE_END = 0.90;
    var OUT_Y = 2.95;
    var OUT_Z = -0.68;
    var CYCLE = 0.06;                     // cycles per second: a token every ~2s
    var TOKEN_SIZE = 0.66;
    var tokens = [];
    for (var i = 0; i < laneCount; i++) {
      var glyph = TOKEN_GLYPHS[i % TOKEN_GLYPHS.length];
      var tokenMat = new T.SpriteMaterial({
        map: arrivalTokenTexture(glyph),
        color: C.cyanSoft,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: T.AdditiveBlending
      });
      var tokenSprite = new T.Sprite(tokenMat);
      tokenSprite.renderOrder = 4;
      tokenSprite.scale.setScalar(TOKEN_SIZE);
      rig.add(tokenSprite);
      tokens.push({
        sprite: tokenSprite,
        mat: tokenMat,
        lane: laneX[i],
        offset: i / laneCount,
        seed: rnd() * Math.PI * 2,
        p0: new T.Vector3(
          laneX[i] - 0.75 - (i % 3) * 0.2,
          QUEUE_Y - 1.4 - (i % 2) * 0.26,
          1.8
        ),
        p1: new T.Vector3(laneX[i] - 0.8, QUEUE_Y - 0.76, 1.28)
      });
    }

    // -- attention arcs: luminous ribbons token to token ------------------
    var arcPairs = laneCount === 8
      ? [[0, 2], [1, 3], [2, 5], [3, 6], [4, 7]]
      : [[0, 2], [1, 3], [2, 4], [3, 5], [1, 4]];
    var arcs = [];
    var arcTmpB = new T.Vector3();
    var arcTmpN = new T.Vector3();
    for (var ai = 0; ai < arcPairs.length; ai++) {
      var ax1 = laneX[arcPairs[ai][0]];
      var ax2 = laneX[arcPairs[ai][1]];
      var arcY = SLAB_CFG[1].y - 0.14;
      var lift = 0.44 + (ai % 3) * 0.11;
      var arcCurve = new T.QuadraticBezierCurve3(
        new T.Vector3(ax1, arcY, 0.34),
        new T.Vector3((ax1 + ax2) / 2, arcY + lift, 0.8),
        new T.Vector3(ax2, arcY, 0.34)
      );
      var pts = arcCurve.getPoints(30);
      var arcPos = new Float32Array(pts.length * 6);
      var arcIndex = [];
      var half = 0.02;
      for (var p = 0; p < pts.length; p++) {
        var p0 = pts[p];
        arcTmpB.subVectors(pts[Math.min(p + 1, pts.length - 1)], pts[Math.max(p - 1, 0)]).normalize();
        arcTmpN.set(arcTmpB.y, -arcTmpB.x, 0);
        if (arcTmpN.lengthSq() < 1e-8) arcTmpN.set(0, 1, 0);
        arcTmpN.normalize();
        arcPos[p * 6] = p0.x + arcTmpN.x * half;
        arcPos[p * 6 + 1] = p0.y + arcTmpN.y * half;
        arcPos[p * 6 + 2] = p0.z;
        arcPos[p * 6 + 3] = p0.x - arcTmpN.x * half;
        arcPos[p * 6 + 4] = p0.y - arcTmpN.y * half;
        arcPos[p * 6 + 5] = p0.z;
        if (p < pts.length - 1) {
          var base = p * 2;
          arcIndex.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
      }
      var arcGeo = new T.BufferGeometry();
      arcGeo.setAttribute('position', new T.BufferAttribute(arcPos, 3));
      arcGeo.setIndex(arcIndex);
      var arcMat = new T.MeshBasicMaterial({
        color: ai % 2 ? C.violetSoft : C.cyanSoft,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide
      });
      var arc = new T.Mesh(arcGeo, arcMat);
      arc.renderOrder = 3;
      rig.add(arc);
      arcs.push({ mat: arcMat, phase: ai * 0.9 });
    }

    // token-position nodes on the attention plate
    var nodePoints = [];
    for (var ni = 0; ni < laneX.length; ni++) {
      nodePoints.push(laneX[ni], SLAB_CFG[1].y - 0.14, 0.4);
    }
    var nodeGeo = new T.BufferGeometry();
    nodeGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(nodePoints), 3));
    var nodeMat = pointsMaterial(0.11, 0.6);
    nodeMat.color = new T.Color(0xd9f2ff);
    var nodes = new T.Points(nodeGeo, nodeMat);
    nodes.renderOrder = 3;
    rig.add(nodes);

    // -- token state machine ----------------------------------------------
    var colorQueue = new T.Color(C.cyanSoft);
    var colorAttention = new T.Color(C.violetSoft);
    var colorMlp = new T.Color(C.signal);
    var colorOut = new T.Color(C.bone);
    var tokenColor = new T.Color();
    var pulseColor = new T.Color();
    var pulseA = new T.Color(C.cyanSoft);
    var pulseB = new T.Color(C.violetSoft);
    var pulseC = new T.Color(C.signal);

    function stageColor(e) {
      tokenColor.copy(colorQueue);
      tokenColor.lerp(colorAttention, smoothstep(0.1, 0.49, e));
      tokenColor.lerp(colorMlp, smoothstep(0.49, 0.82, e));
      tokenColor.lerp(colorOut, smoothstep(0.82, 1.0, e));
      return tokenColor;
    }

    function poseToken(tok, u, t, reduced) {
      var pos = tok.sprite.position;
      var opacity = 0.95;
      var scale = 1;
      var e = 0;

      if (u < ARRIVE) {
        var k = smooth(u / ARRIVE);
        var om = 1 - k;
        pos.x = om * om * tok.p0.x + 2 * om * k * tok.p1.x + k * k * tok.lane;
        pos.y = om * om * tok.p0.y + 2 * om * k * tok.p1.y + k * k * QUEUE_Y;
        pos.z = om * om * tok.p0.z + 2 * om * k * tok.p1.z + k * k * QUEUE_Z;
        opacity = 0.24 + 0.72 * smoothstep(0.08, 0.62, u / ARRIVE);
      } else if (u < QUEUE_END) {
        pos.x = tok.lane;
        pos.y = QUEUE_Y + (reduced ? 0 : Math.sin(t * 1.15 + tok.seed) * 0.022);
        pos.z = QUEUE_Z;
        opacity = 0.95;
      } else if (u < RISE_END) {
        var kr = (u - QUEUE_END) / (RISE_END - QUEUE_END);
        e = smooth(kr);
        pos.x = tok.lane + (reduced ? 0 : Math.sin(e * Math.PI * 2 + tok.seed) * 0.035);
        pos.y = QUEUE_Y + (OUT_Y - QUEUE_Y) * e;
        pos.z = QUEUE_Z + (OUT_Z - QUEUE_Z) * e;
        opacity = 0.95;
      } else {
        var kOut = (u - RISE_END) / (1 - RISE_END);
        pos.x = tok.lane + kOut * 0.46;
        pos.y = OUT_Y + kOut * 0.75;
        pos.z = OUT_Z + kOut * 0.24;
        opacity = 0.98 * Math.pow(1 - kOut, 1.7);
        scale = 1 + 0.24 * kOut;
        e = 1;
      }

      if (e > 0) stageColor(e);
      else tokenColor.copy(colorQueue);

      if (!reduced && e > 0.02 && e < 0.99) {
        var flash = Math.max(0, 1 - Math.abs(e - 0.49) / 0.07);
        flash = Math.max(flash, Math.max(0, 1 - Math.abs(e - 0.82) / 0.07));
        opacity = Math.min(1, opacity + flash * 0.05);
        scale *= 1 + flash * 0.18;
      }

      tok.mat.opacity = opacity;
      tok.mat.color.copy(tokenColor);
      tok.sprite.scale.setScalar(TOKEN_SIZE * scale);
      tok.sprite.visible = opacity > 0.02;
    }

    // one clean still: four tokens queued, others caught along the stack
    var STILL = laneCount === 8
      ? [0.245, 0.52, 0.275, 0.68, 0.31, 0.84, 0.345, 0.91]
      : [0.245, 0.53, 0.29, 0.70, 0.335, 0.91];
    var STILL_PULSES = [0.18, 0.42, 0.66, 0.9];

    // light: unchanged in spirit — a cool key and a violet rim for the stack
    var cyanLight = new T.PointLight(C.cyan, 2.4, 18, 2);
    cyanLight.position.set(5.2, 3.6, -1.6);
    g.add(cyanLight);
    var violetLight = new T.PointLight(C.violet, 1.3, 18, 2);
    violetLight.position.set(2.6, 4.6, 1.2);
    g.add(violetLight);

    return {
      group: g,
      hoverables: [],
      update: function (dt, t) {
        if (REDUCED) {
          for (var s = 0; s < tokens.length; s++) poseToken(tokens[s], STILL[s], 0, true);
          for (var a = 0; a < arcs.length; a++) arcs[a].mat.opacity = 0.3 + (a % 3) * 0.07;
          for (var b = 0; b < slabs.length; b++) {
            slabs[b].gridMat.opacity = 0.95;
            slabs[b].edgeMat.opacity = 0.7;
          }
          nodeMat.opacity = 0.55;
          for (var q = 0; q < spinePulses.length; q++) {
            var sp = spinePulses[q];
            var spu = STILL_PULSES[q];
            sp.sprite.position.y = lerp(SPINE_BOTTOM, SPINE_TOP, spu);
            sp.sprite.material.opacity = 0.55;
            sp.sprite.material.color.copy(pulseA).lerp(pulseB, spu * 2);
          }
          spineMat.opacity = 0.85;
          rig.rotation.set(0, -0.32, 0);
          return;
        }

        for (var i = 0; i < tokens.length; i++) {
          var u = (t * CYCLE + tokens[i].offset) % 1;
          if (u < 0) u += 1;
          poseToken(tokens[i], u, t, false);
        }
        for (var j = 0; j < arcs.length; j++) {
          var pulse = 0.5 + 0.5 * Math.sin(t * 0.85 - arcs[j].phase);
          arcs[j].mat.opacity = 0.16 + 0.72 * pulse * pulse * pulse;
        }
        nodeMat.opacity = 0.4 + Math.sin(t * 0.85 + 0.4) * 0.14;
        for (var k = 0; k < slabs.length; k++) {
          slabs[k].gridMat.opacity = 0.9 + Math.sin(t * 0.5 + slabs[k].phase) * 0.06;
          slabs[k].edgeMat.opacity = 0.58 + Math.sin(t * 0.42 + slabs[k].phase) * 0.08;
        }

        // pulses climb the data spine INPUT → OUTPUT
        for (var m = 0; m < spinePulses.length; m++) {
          var pSprite = spinePulses[m];
          var pu = (t * 0.24 + m / spinePulses.length) % 1;
          if (pu < 0) pu += 1;
          pSprite.sprite.position.y = lerp(SPINE_BOTTOM, SPINE_TOP, pu);
          pSprite.sprite.material.opacity = 0.2 + 0.7 * Math.sin(pu * Math.PI);
          pulseColor.copy(pulseA).lerp(pulseB, smoothstep(0, 0.5, pu)).lerp(pulseC, smoothstep(0.5, 1, pu));
          pSprite.sprite.material.color.copy(pulseColor);
        }

        rowMat.opacity = 0.28 + Math.sin(t * 0.7) * 0.06;
        spineMat.opacity = 0.78 + Math.sin(t * 0.6) * 0.08;
        motes.rotation.y = t * 0.025;

        // a very slow sway keeps the stack reading as an object, not a card
        rig.rotation.y = -0.32 + Math.sin(t * 0.11) * 0.022;
        rig.rotation.x = Math.sin(t * 0.07 + 0.6) * 0.012;
      }
    };
  }

  /* --- 6.1 The Model ---------------------------------------------------- */
  // The field is a story about 12 past projects and 2 next ones:
  //   fit 0   a flat average — obviously misses every point
  //   fit .5  a smooth line-item fit — close, never exact
  //   fit 1   memorised history — threads every point it was shown, including
  //           the two next-project markers it should never have seen
  var MODEL_ANCHORS = [];

  function modelShape(x, z) {
    return 0.52 * Math.sin(x * 0.92 + 0.5) * Math.cos(z * 0.78 - 0.2) +
      0.30 * Math.cos(x * 0.55 - z * 0.62) +
      0.16 * Math.sin((x + z) * 1.55);
  }

  function fitRipple(x, z, t) {
    return Math.sin(x * 4.1 + t * 1.5) * Math.cos(z * 3.7 - t * 0.8) +
      0.62 * Math.sin((x - z) * 6.8 - t * 2.1) +
      0.34 * Math.cos(x * 8.9 + z * 6.1 + t * 1.2);
  }

  function rawSurfaceHeight(x, z, fit, t) {
    var follow = smoothstep(0.06, 0.42, fit);
    var over = smoothstep(0.62, 1.0, fit);
    var y = modelShape(x, z) * follow;
    // memorisation: a high-frequency wrinkle a smooth fit never shows. Kept
    // small so the surface can still thread the points at mesh resolution.
    y += over * fitRipple(x, z, t) * 0.16;
    return y;
  }

  // Inverse-distance blend of the residual at every project point. At fit = 1
  // the surface is pulled exactly onto each marker (overfit); at fit <= 0.5
  // the weight is zero and the surface stays a smooth generalisation.
  // `residuals` is recomputed once per frame by the room's update().
  function surfaceHeight(x, z, fit, t, residuals) {
    var y = rawSurfaceHeight(x, z, fit, t);
    var over = smoothstep(0.62, 1.0, fit);
    if (over <= 0.0001 || !residuals || !MODEL_ANCHORS.length) return y;
    var num = 0;
    var den = 0;
    for (var j = 0; j < MODEL_ANCHORS.length; j++) {
      var a = MODEL_ANCHORS[j];
      var dx = x - a.x;
      var dz = z - a.z;
      var d2 = dx * dx + dz * dz + 0.032;
      var w = 1 / d2;
      w *= w;                            // sharpen: each point wins locally
      num += w * residuals[j];
      den += w;
    }
    return y + over * (num / den);
  }

  function buildModel() {
    var g = new T.Group();
    var mobile = isMobile();

    var field = new T.Group();
    field.position.set(4.25, 2.6, -4.2);
    field.rotation.set(-0.3, 0.16, 0);
    g.add(field);

    var W = 4.9, D = 4.0;
    var segX = mobile ? 26 : 44;
    var segZ = mobile ? 20 : 34;

    // horizontal grid geometry, y displaced in the update loop
    var vertsX = segX + 1, vertsZ = segZ + 1;
    var vCount = vertsX * vertsZ;
    var pos = new Float32Array(vCount * 3);
    var uv = new Float32Array(vCount * 2);
    var baseX = new Float32Array(vCount);
    var baseZ = new Float32Array(vCount);
    var k = 0;
    for (var zi = 0; zi < vertsZ; zi++) {
      var z = -D / 2 + D * (zi / segZ);
      for (var xi = 0; xi < vertsX; xi++) {
        var x = -W / 2 + W * (xi / segX);
        pos[k * 3] = x;
        pos[k * 3 + 1] = 0;
        pos[k * 3 + 2] = z;
        uv[k * 2] = xi / segX;
        uv[k * 2 + 1] = zi / segZ;
        baseX[k] = x;
        baseZ[k] = z;
        k++;
      }
    }
    var index = [];
    for (zi = 0; zi < segZ; zi++) {
      for (xi = 0; xi < segX; xi++) {
        var a = zi * vertsX + xi;
        var b = a + 1;
        var c = a + vertsX;
        var d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    }
    var surfGeo = new T.BufferGeometry();
    surfGeo.setAttribute('position', new T.BufferAttribute(pos, 3));
    surfGeo.setAttribute('uv', new T.BufferAttribute(uv, 2));
    surfGeo.setIndex(index);
    surfGeo.computeVertexNormals();

    var surfMat = new T.MeshStandardMaterial({
      color: C.voidHigh,
      roughness: 0.52,
      metalness: 0.42,
      transparent: true,
      opacity: 0.5,
      side: T.DoubleSide,
      depthWrite: false,
      emissive: C.violet,
      emissiveIntensity: 0.16
    });
    var surface = new T.Mesh(surfGeo, surfMat);
    surface.renderOrder = 0;
    field.add(surface);

    var wireMat = new T.MeshBasicMaterial({
      color: C.cyanSoft,
      wireframe: true,
      transparent: true,
      opacity: 0.17,
      depthWrite: false
    });
    var wire = new T.Mesh(surfGeo, wireMat);
    wire.renderOrder = 1;
    field.add(wire);

    // ---- 14 project points, countable at a glance -----------------------
    // 12 past projects (violet): four sites across, three down, on a slightly
    // jittered lattice so they read as data rather than noise.
    MODEL_ANCHORS.length = 0;
    var rnd = seeded(37);
    var PAST = [
      [-1.95, -1.46], [-0.65, -1.52], [0.65, -1.40], [1.90, -1.50],
      [-1.86, 0.00], [-0.55, 0.06], [0.60, -0.03], [1.84, 0.05],
      [-1.70, 1.44], [-0.50, 1.52], [0.70, 1.42], [1.95, 1.50]
    ];
    var PAST_N = PAST.length;
    var pastPos = new Float32Array(PAST_N * 3);
    for (var pi = 0; pi < PAST_N; pi++) {
      var px = PAST[pi][0];
      var pz = PAST[pi][1];
      var py = modelShape(px, pz) + (rnd() - 0.5) * 0.5; // quoted project cost
      pastPos[pi * 3] = px;
      pastPos[pi * 3 + 1] = py;
      pastPos[pi * 3 + 2] = pz;
      MODEL_ANCHORS.push({ x: px, y: py, z: pz });
    }
    var pastGeo = new T.BufferGeometry();
    pastGeo.setAttribute('position', new T.BufferAttribute(pastPos, 3));
    var pastMat = pointsMaterial(mobile ? 0.34 : 0.17, 0.95);
    pastMat.color = new T.Color(C.violetSoft);
    var pastPoints = new T.Points(pastGeo, pastMat);
    pastPoints.renderOrder = 2;
    field.add(pastPoints);

    // ---- 2 next projects the model has never seen (amber) ---------------
    var NEXT = [
      [-1.28, 1.80],
      [1.58, 1.74]
    ];
    var NEXT_N = NEXT.length;
    var NEXT_Y = new Float32Array(NEXT_N);
    var nextPos = new Float32Array(NEXT_N * 3);
    for (var ni = 0; ni < NEXT_N; ni++) {
      var nx = NEXT[ni][0];
      var nz = NEXT[ni][1];
      var ny = modelShape(nx, nz) + 0.52;                // the true next cost
      NEXT_Y[ni] = ny;
      nextPos[ni * 3] = nx;
      nextPos[ni * 3 + 1] = ny;
      nextPos[ni * 3 + 2] = nz;
      MODEL_ANCHORS.push({ x: nx, y: ny, z: nz });
    }
    var nextGeo = new T.BufferGeometry();
    nextGeo.setAttribute('position', new T.BufferAttribute(nextPos, 3));
    var nextMat = pointsMaterial(mobile ? 0.48 : 0.28, 1);
    nextMat.color = new T.Color(C.signal);
    var nextPoints = new T.Points(nextGeo, nextMat);
    nextPoints.renderOrder = 4;
    field.add(nextPoints);

    // amber halo + error stem: the gap between the prediction (the surface)
    // and a project no model has been allowed to see.
    var nextHalos = [];
    var stemPos = new Float32Array(NEXT_N * 2 * 3);
    var stemGeo = new T.BufferGeometry();
    stemGeo.setAttribute('position', new T.BufferAttribute(stemPos, 3));
    var stemMat = new T.LineBasicMaterial({
      color: C.signal, transparent: true, opacity: 0.5, depthWrite: false
    });
    var stems = new T.LineSegments(stemGeo, stemMat);
    stems.renderOrder = 3;
    field.add(stems);
    for (var hi = 0; hi < NEXT_N; hi++) {
      var nextHalo = glowSprite(C.signal, 1.05, 0.42);
      nextHalo.position.set(NEXT[hi][0], NEXT_Y[hi], NEXT[hi][1]);
      field.add(nextHalo);
      nextHalos.push(nextHalo);
    }
    var residuals = new Float32Array(MODEL_ANCHORS.length);

    // ground rings beneath the field
    var ringGroup = new T.Group();
    ringGroup.position.set(4.25, 0.02, -4.2);
    g.add(ringGroup);
    [[2.3, 0.12, 64], [3.0, 0.07, 64], [3.7, 0.04, 64]].forEach(function (cfg) {
      var rg = new T.RingGeometry(cfg[0] - 0.01, cfg[0], mobile ? 40 : cfg[2]);
      var rm = new T.MeshBasicMaterial({
        color: C.cyan, transparent: true, opacity: cfg[1], side: T.DoubleSide, depthWrite: false
      });
      var ring = new T.Mesh(rg, rm);
      ring.rotation.x = -Math.PI / 2;
      ringGroup.add(ring);
    });

    var aura = glowSprite(C.violet, 9, 0.1);
    aura.position.set(4.4, 1.0, -9.5);
    g.add(aura);

    var cyanLight = new T.PointLight(C.cyan, 2.2, 22, 2);
    cyanLight.position.set(4.25, 7.0, -1.0);
    g.add(cyanLight);
    var violetLight = new T.PointLight(C.violet, 1.3, 18, 2);
    violetLight.position.set(-0.4, 2.6, -3.0);
    g.add(violetLight);

    var wireColorA = new T.Color(C.cyanSoft);
    var wireColorB = new T.Color(C.signal);
    var surfEmA = new T.Color(C.violet);
    var surfEmB = new T.Color(C.signal);
    var tmpColor = new T.Color();

    return {
      group: g,
      hoverables: [],
      update: function (dt, t) {
        var fit = state.fit;
        var over = smoothstep(0.62, 1.0, fit);

        // how far the current surface is from each of the 14 project points;
        // the memorised half of the morph pulls it onto every one of them.
        for (var q = 0; q < MODEL_ANCHORS.length; q++) {
          var an = MODEL_ANCHORS[q];
          residuals[q] = an.y - rawSurfaceHeight(an.x, an.z, fit, t);
        }

        // surface displacement
        var arr = surfGeo.attributes.position.array;
        for (var i = 0; i < vCount; i++) {
          arr[i * 3 + 1] = surfaceHeight(baseX[i], baseZ[i], fit, t, residuals);
        }
        surfGeo.attributes.position.needsUpdate = true;
        surfGeo.computeVertexNormals();

        // the next projects never move; only the prediction does. The stems
        // are the visible error: long and honest at fit 0/.5, gone at fit 1
        // because the overfit surface has wrongly threaded both markers.
        var sp = stemGeo.attributes.position.array;
        for (var m = 0; m < NEXT_N; m++) {
          var mx = NEXT[m][0];
          var mz = NEXT[m][1];
          var sy = surfaceHeight(mx, mz, fit, t, residuals);
          sp[m * 6] = mx;
          sp[m * 6 + 1] = NEXT_Y[m];
          sp[m * 6 + 2] = mz;
          sp[m * 6 + 3] = mx;
          sp[m * 6 + 4] = sy;
          sp[m * 6 + 5] = mz;
        }
        stemGeo.attributes.position.needsUpdate = true;
        if (!REDUCED) {
          for (var h = 0; h < nextHalos.length; h++) {
            nextHalos[h].material.opacity = 0.3 + Math.sin(t * 1.3 + h * 2.1) * 0.1;
          }
        }

        // a little colour language: cyan is useful, amber signals strain
        tmpColor.copy(wireColorA).lerp(wireColorB, over * 0.55);
        wireMat.color.copy(tmpColor);
        wireMat.opacity = 0.14 + over * 0.16;
        tmpColor.copy(surfEmA).lerp(surfEmB, over * 0.35);
        surfMat.emissive.copy(tmpColor);
        surfMat.emissiveIntensity = 0.16 + over * 0.28;

        if (!REDUCED) {
          field.rotation.z = Math.sin(t * 0.18) * 0.012;
          aura.material.opacity = 0.1 + Math.sin(t * 0.4) * 0.02;
        }
      }
    };
  }

  /* --- 6.2 Capabilities · one crystal, six facets ------------------------ */
  // Each facet carries one capability: an etched glyph, a mono label and an
  // emissive rim. The crystal is one sculptural object; the six facets are
  // grafted onto its hexagonal body so they read as cuts, not as six pods.
  function capabilityFacetTexture(cap, index) {
    var tone = itemColor(cap, index);
    var kind = CAP_GLYPH[cap && cap.id] || CAP_GLYPH_ORDER[index % CAP_GLYPH_ORDER.length];
    var num = (cap && cap.num) ? String(cap.num) : pad2(index + 1);
    var shortName = String((cap && (cap.short || cap.name)) || 'Capability').toUpperCase().slice(0, 18);
    return texture(256, 384, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      // etched facet frame
      ctx.strokeStyle = hexToRgba(tone, 0.3);
      ctx.lineWidth = 2;
      roundRect(ctx, 12, 12, w - 24, h - 24, 10);
      ctx.stroke();
      // a quiet brace mark at the top, like a cut on a gem
      ctx.strokeStyle = hexToRgba(tone, 0.16);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w * 0.3, 24);
      ctx.lineTo(w * 0.5, 40);
      ctx.lineTo(w * 0.7, 24);
      ctx.stroke();
      drawGlyph(ctx, kind, w / 2, h * 0.43, Math.min(w, h) * 0.58, hexToRgba(tone, 0.95));
      // mono label, etched under the glyph
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(233,238,252,0.8)';
      ctx.font = '600 23px ' + MONO;
      ctx.fillText(shortName, w / 2, h - 48);
      ctx.fillStyle = hexToRgba(tone, 0.95);
      ctx.font = '500 17px ' + MONO;
      ctx.fillText(num, w / 2, h - 24);
    });
  }

  function capabilityLabelTexture(cap, index) {
    var tone = itemColor(cap, index);
    var num = (cap && cap.num) ? String(cap.num) : pad2(index + 1);
    var shortName = String((cap && (cap.short || cap.name)) || 'Capability').toUpperCase().slice(0, 20);
    return texture(512, 128, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = hexToRgba(tone, 0.95);
      ctx.font = '600 38px ' + MONO;
      ctx.fillText(num + ' \u00b7 ' + shortName, w / 2, h / 2);
    });
  }

  function buildCapabilities() {
    var g = new T.Group();
    var mobile = isMobile();
    var rnd = seeded(53);
    var items = [];
    var hoverables = [];
    var count = 6;
    var CRYSTAL_X = 4.35;
    var CRYSTAL_Y = 2.82;
    var CRYSTAL_Z = -4.4;
    var FACE_W = 1.09;
    var FACE_H = 1.6;
    var R = 1.12;                        // hexagon circumradius: ~2.2 across
    var BODY_H = 1.66;
    var TIP_H = 0.47;                    // ~2.6 tall with both points
    var apothem = R * Math.cos(Math.PI / 6);
    var FACE_ANGLE = [];
    // direction from the crystal to the room-2 camera, so a focused facet
    // can be presented square to the viewer
    var CAM_AZ = Math.atan2(0.1 - CRYSTAL_X, 13.5 - CRYSTAL_Z);

    var crystal = new T.Group();
    crystal.position.set(CRYSTAL_X, CRYSTAL_Y, CRYSTAL_Z);
    // read as a sculptural object at hero scale, not a small ornament
    crystal.scale.setScalar(1.62);
    crystal.rotation.x = 0.13;
    g.add(crystal);

    // one glass body: hexagonal prism with a point at each end
    var glassMat = new T.MeshPhysicalMaterial({
      color: C.voidHigh,
      emissive: C.violet,
      emissiveIntensity: 0.12,
      metalness: 0.42,
      roughness: 0.24,
      clearcoat: 0.72,
      clearcoatRoughness: 0.22,
      transparent: true,
      opacity: 0.42,
      side: T.DoubleSide,
      depthWrite: false
    });
    var prism = new T.Mesh(new T.CylinderGeometry(R, R, BODY_H, 6, 1, true), glassMat);
    crystal.add(prism);
    var tipTop = new T.Mesh(new T.ConeGeometry(R, TIP_H, 6), glassMat);
    tipTop.position.y = BODY_H / 2 + TIP_H / 2;
    crystal.add(tipTop);
    var tipBottom = new T.Mesh(new T.ConeGeometry(R, TIP_H, 6), glassMat);
    tipBottom.rotation.x = Math.PI;
    tipBottom.position.y = -(BODY_H / 2 + TIP_H / 2);
    crystal.add(tipBottom);

    // a quiet inner shard, so the glass has depth
    var inner = new T.Mesh(
      new T.OctahedronGeometry(0.34, 0),
      new T.MeshBasicMaterial({
        color: C.cyanSoft, wireframe: true, transparent: true, opacity: 0.3, depthWrite: false
      })
    );
    crystal.add(inner);
    var coreGlow = glowSprite(C.violetSoft, 2.8, 0.2);
    crystal.add(coreGlow);

    // six broad facets, one per capability (same geometry, own texture)
    var facetGeo = new T.PlaneGeometry(FACE_W, FACE_H);
    var rimGeo = new T.BufferGeometry().setFromPoints([
      new T.Vector3(-FACE_W / 2, FACE_H / 2, 0),
      new T.Vector3(FACE_W / 2, FACE_H / 2, 0),
      new T.Vector3(FACE_W / 2, -FACE_H / 2, 0),
      new T.Vector3(-FACE_W / 2, -FACE_H / 2, 0)
    ]);

    for (var i = 0; i < count; i++) {
      var cap = capabilitiesData[i] || null;
      var tone = itemColor(cap, i);
      // side face midpoint of a hexagon with vertices every 60 degrees
      var angle = i * Math.PI / 3 + Math.PI / 6;
      FACE_ANGLE.push(angle);

      var facetRoot = new T.Group();
      facetRoot.position.set(Math.sin(angle) * apothem, 0, Math.cos(angle) * apothem);
      facetRoot.rotation.y = angle;
      crystal.add(facetRoot);

      var faceMat = new T.MeshBasicMaterial({
        map: capabilityFacetTexture(cap, i),
        transparent: true,
        depthWrite: false,
        side: T.FrontSide,
        opacity: 0.88
      });
      var face = new T.Mesh(facetGeo, faceMat);
      face.position.z = 0.014;
      facetRoot.add(face);

      var rimMat = new T.LineBasicMaterial({
        color: tone, transparent: true, opacity: 0.34, depthWrite: false
      });
      var rim = new T.LineLoop(rimGeo, rimMat);
      rim.position.z = 0.02;
      facetRoot.add(rim);

      // the small mono label lifts out of the facet on hover / focus
      var labelMat = new T.SpriteMaterial({
        map: capabilityLabelTexture(cap, i),
        transparent: true,
        depthWrite: false,
        opacity: 0
      });
      var label = new T.Sprite(labelMat);
      label.scale.set(1.32, 0.33, 1);
      label.position.set(0, -0.94, 0.08);
      label.visible = false;
      facetRoot.add(label);

      face.userData.capId = (cap && cap.id) || '';
      hoverables.push(face);

      items.push({
        id: (cap && cap.id) || null,
        faceMat: faceMat,
        rimMat: rimMat,
        labelMat: labelMat,
        label: label,
        baseLabelY: -0.94,
        toneColor: new T.Color(tone),
        phase: i * 0.9 + rnd() * 0.4,
        focus: 0,
        hover: 0
      });
    }

    var underGlow = glowSprite(C.violet, 7.4, 0.15);
    underGlow.position.set(CRYSTAL_X, 1.18, CRYSTAL_Z);
    g.add(underGlow);
    var underCyan = glowSprite(C.cyan, 4.4, 0.1);
    underCyan.position.set(CRYSTAL_X + 0.3, 1.52, CRYSTAL_Z);
    g.add(underCyan);

    // a few motes, drifting through the light under the crystal
    var moteCount = mobile ? 55 : 120;
    var moteGeo = new T.BufferGeometry();
    var motePos = cloudPositions(moteCount, 3.6, rnd);
    for (var md = 0; md < moteCount; md++) {
      motePos[md * 3] += CRYSTAL_X;
      motePos[md * 3 + 1] = motePos[md * 3 + 1] * 0.55 + CRYSTAL_Y - 0.5;
      motePos[md * 3 + 2] += CRYSTAL_Z;
    }
    moteGeo.setAttribute('position', new T.BufferAttribute(motePos, 3));
    var moteMat = pointsMaterial(mobile ? 0.06 : 0.05, 0.32);
    moteMat.color = new T.Color(C.cyanSoft);
    var motes = new T.Points(moteGeo, moteMat);
    g.add(motes);

    var bgGlow = glowSprite(C.violet, 23, 0.1);
    bgGlow.position.set(3.4, 3.0, -10.5);
    g.add(bgGlow);

    var keyLight = new T.PointLight(C.cyan, 1.7, 24, 2);
    keyLight.position.set(3.4, 5.1, 2.6);
    g.add(keyLight);
    var fillLight = new T.PointLight(C.violet, 1.3, 20, 2);
    fillLight.position.set(-0.4, 2.6, -1.6);
    g.add(fillLight);

    var tmpColor = new T.Color();
    var signalColor = new T.Color(C.signal);
    var spin = 0;
    var focusLevel = 0;
    var TWO_PI = Math.PI * 2;

    return {
      group: g,
      hoverables: hoverables,
      update: function (dt, t) {
        var focused = -1;
        for (var i = 0; i < items.length; i++) {
          if (state.focusCapability && state.focusCapability === items[i].id) { focused = i; break; }
        }
        focusLevel = approach(focusLevel, focused >= 0 ? 1 : 0, 5.0, dt);

        // free drift stops while a facet is presented
        if (!REDUCED && focusLevel < 0.02) spin += dt * 0.14;
        var rotTarget = spin;
        if (focused >= 0) {
          var wish = CAM_AZ - FACE_ANGLE[focused];
          var delta = wish - spin;
          wish = spin + delta - Math.round(delta / TWO_PI) * TWO_PI; // short way
          rotTarget = wish;
        }
        if (REDUCED) {
          crystal.rotation.y = rotTarget;
        } else {
          crystal.rotation.y = damp(crystal.rotation.y, lerp(spin, rotTarget, focusLevel), 6.5, dt);
        }

        // float, very slowly
        crystal.position.y = CRYSTAL_Y + (REDUCED ? 0 : Math.sin(t * 0.47) * 0.055);
        crystal.position.z = CRYSTAL_Z + (REDUCED ? 0 : Math.sin(t * 0.31 + 1.1) * 0.03);
        if (!REDUCED) crystal.rotation.z = Math.sin(t * 0.23) * 0.02;
        inner.rotation.y += dt * 0.2;
        inner.rotation.x -= dt * 0.13;

        for (var j = 0; j < items.length; j++) {
          var it = items[j];
          var isFocus = focused === j;
          var wantHover = (state.hover && state.hover.kind === 'capability' && state.hover.id === it.id) ? 1 : 0;
          it.focus = approach(it.focus, isFocus ? 1 : 0, 6.5, dt);
          it.hover = approach(it.hover, wantHover, 10, dt);
          var level = Math.max(it.focus, it.hover);
          var dim = focusLevel * (1 - it.focus);

          it.faceMat.opacity = 0.88 + level * 0.12 - dim * 0.5;
          it.rimMat.opacity = 0.42 + level * 0.56 - dim * 0.2;
          tmpColor.copy(it.toneColor).lerp(signalColor, it.focus * 0.85);
          it.rimMat.color.copy(tmpColor);

          var labelLevel = Math.max(it.hover, it.focus);
          it.labelMat.opacity = labelLevel * 0.95 * (1 - dim * 0.4);
          it.label.visible = it.labelMat.opacity > 0.02;
          if (!REDUCED) it.label.position.y = it.baseLabelY + labelLevel * 0.2;
        }

        if (!REDUCED) {
          underGlow.material.opacity = 0.13 + Math.sin(t * 0.5) * 0.03;
          underCyan.material.opacity = 0.08 + Math.sin(t * 0.37 + 1.2) * 0.02;
          bgGlow.material.opacity = 0.09 + Math.sin(t * 0.35) * 0.02;
          coreGlow.material.opacity = 0.18 + Math.sin(t * 0.6 + 0.7) * 0.04;
          motes.rotation.y = t * 0.02;
        }
      }
    };
  }

  /* --- 6.3 Sectors · the digital rain ----------------------------------- */
  // The six holographic windows are gone. In their place: a deep field of
  // falling glyph columns with real parallax, plus six anchored single-glyph
  // streams — one per use-case id — that focusSector() can lift and brighten.
  // Nothing here is pickable any more, so hoverables stays empty.
  var RAIN_KANA = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
  var RAIN_LATIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  var RAIN_DIGITS = '0123456789';
  var RAIN_FONT = '"Cascadia Mono", Consolas, ui-monospace, monospace';

  function rainChar(rnd) {
    var r = rnd();
    if (r < 0.48) return RAIN_KANA.charAt(Math.floor(rnd() * RAIN_KANA.length));
    if (r < 0.85) return RAIN_LATIN.charAt(Math.floor(rnd() * RAIN_LATIN.length));
    return RAIN_DIGITS.charAt(Math.floor(rnd() * RAIN_DIGITS.length));
  }

  // One curtain tile: columns of glyphs with a bright head and a fading tail,
  // drawn once to a canvas, then scrolled by texture offset. The column
  // pattern wraps modulo the tile, so tiling has no visible seam. The alpha
  // fades asymmetrically at the canvas edges: wide and sparse over the left
  // third (where the copy sits), gentler near the chapter rail on the right.
  function rainCurtainTexture(seedNum, canvasW, mobile) {
    var rnd = seeded(seedNum);
    return texture(canvasW, 1024, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var CELL = 16;
      var cols = Math.floor(w / CELL);
      var rows = Math.floor(h / CELL);
      var leftFrac = mobile ? 0.34 : 0.30;
      var rightFrac = mobile ? 0.10 : 0.03;
      for (var c = 0; c < cols; c++) {
        var across = c / (cols - 1);
        var fadeL = smooth(Math.min(1, across / leftFrac));
        var fadeR = smooth(Math.min(1, (1 - across) / rightFrac));
        var edgeFade = Math.min(fadeL, fadeR);
        if (edgeFade < 0.04) continue;
        var leftBand = smooth(Math.min(1, across / 0.36));
        // dimmer and sparser over the left band so the stat row stays calm
        if (rnd() < 0.12 + (1 - leftBand) * 0.44) continue;
        var colAlpha = (0.45 + rnd() * 0.55) *
          (0.32 + 0.68 * edgeFade) *
          (0.62 + 0.38 * leftBand);
        var head = Math.floor(rnd() * rows);
        var len = 10 + Math.floor(rnd() * (rows * 0.72));
        var cx = c * CELL + CELL / 2;
        var dim = (mobile ? 0.9 : 0.75) + rnd() * 0.25;
        for (var j = 0; j < len; j++) {
          var row = (head - j + rows * 4) % rows;
          var gy = row * CELL + CELL / 2;
          var fall = 1 - j / len;
          var alpha = colAlpha * (0.05 + 0.95 * Math.pow(fall, 1.8)) * dim;
          if (j === 0) {
            ctx.font = '600 ' + (CELL + 1) + 'px ' + RAIN_FONT;
            ctx.fillStyle = 'rgba(214,255,232,' + Math.min(1, alpha + 0.25) + ')';
            ctx.shadowColor = 'rgba(57,255,156,0.85)';
            ctx.shadowBlur = 6;
          } else {
            ctx.font = '600 ' + (CELL - 2) + 'px ' + RAIN_FONT;
            ctx.fillStyle = 'rgba(57,255,156,' + alpha + ')';
            ctx.shadowBlur = 0;
          }
          ctx.fillText(rainChar(rnd), cx, gy);
        }
        ctx.shadowBlur = 0;
      }
    }, { repeat: [1, 2] });
  }

  // The six anchored streams: a brighter, single-column strip.
  function rainStreamTexture(seedNum) {
    var rnd = seeded(seedNum);
    return texture(32, 1024, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var CELL = 16;
      var rows = Math.floor(h / CELL);
      var head = Math.floor(rnd() * rows);
      var len = 26 + Math.floor(rnd() * 30);
      for (var j = 0; j < len; j++) {
        var row = (head - j + rows * 4) % rows;
        var gy = row * CELL + CELL / 2;
        var fall = 1 - j / len;
        var alpha = 0.07 + 0.93 * Math.pow(fall, 1.5);
        if (j === 0) {
          ctx.font = '600 17px ' + RAIN_FONT;
          ctx.fillStyle = 'rgba(224,255,238,' + alpha + ')';
          ctx.shadowColor = 'rgba(57,255,156,0.9)';
          ctx.shadowBlur = 6;
        } else {
          ctx.font = '600 15px ' + RAIN_FONT;
          ctx.fillStyle = 'rgba(57,255,156,' + alpha * 0.85 + ')';
          ctx.shadowBlur = 0;
        }
        ctx.fillText(rainChar(rnd), w / 2, gy);
      }
    }, { repeat: [1, 2] });
  }

  function rainLabelTexture(sector, index) {
    var id = (sector && sector.id) ? sector.id : ('sector-' + (index + 1));
    var text = id.toUpperCase();
    return texture(256, 64, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = '600 19px ' + MONO;
      var width = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(57,255,156,0.95)';
      ctx.beginPath();
      ctx.arc(10, 31, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(233,238,252,0.92)';
      ctx.fillText(text, 23, 30);
      ctx.fillStyle = 'rgba(57,255,156,0.35)';
      ctx.fillRect(23, 43, Math.min(200, width), 1.5);
    });
  }

  function buildSectors() {
    var g = new T.Group();
    var mobile = isMobile();
    var rnd = seeded(89);
    var TILE = 20;                          // world units of one vertical tile
    var canvasW = mobile ? 320 : 416;
    var wallW = canvasW / 51.2;             // keeps the glyph cells roughly square
    var wallGeo = new T.PlaneGeometry(wallW, 40);

    // Deeper layers scroll slower and darker: that reads as distance.
    var layerCfg = mobile ? [
      { x: 5.80, y: 3.60, z: -2.9, speed: 2.00, opacity: 0.95, tint: 0xffffff, seed: 401 },
      { x: 6.05, y: 3.70, z: -4.6, speed: 1.25, opacity: 0.68, tint: 0xcfeaff, seed: 402 }
    ] : [
      { x: 4.25, y: 3.60, z: -2.7, speed: 2.15, opacity: 0.84, tint: 0xffffff, seed: 401 },
      { x: 4.55, y: 3.70, z: -4.3, speed: 1.45, opacity: 0.62, tint: 0xd9fff0, seed: 402 },
      { x: 4.85, y: 3.80, z: -6.0, speed: 0.95, opacity: 0.44, tint: 0xbfe8ff, seed: 403 },
      { x: 5.10, y: 3.90, z: -7.7, speed: 0.62, opacity: 0.28, tint: 0xc9c2ff, seed: 404 }
    ];
    var layers = [];
    for (var li = 0; li < layerCfg.length; li++) {
      var lc = layerCfg[li];
      var tex = rainCurtainTexture(lc.seed, canvasW, mobile);
      tex.offset.set(0, 0.13 + li * 0.21);
      var mat = new T.MeshBasicMaterial({
        map: tex,
        color: lc.tint,
        transparent: true,
        opacity: lc.opacity,
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide
      });
      var mesh = new T.Mesh(wallGeo, mat);
      mesh.position.set(lc.x, lc.y, lc.z);
      mesh.rotation.y = Math.atan2(0.1 - lc.x, 13.6 - lc.z) + (rnd() - 0.5) * 0.06;
      g.add(mesh);
      layers.push({
        tex: tex,
        mat: mat,
        baseOpacity: lc.opacity,
        speed: lc.speed,
        phase: rnd() * Math.PI * 2
      });
    }

    // Six anchored streams, spread across the field: one per use-case id.
    var anchorGeo = new T.PlaneGeometry(0.625, 40);
    var anchorX = mobile
      ? [4.0, 4.8, 5.6, 6.4, 7.2, 8.0]
      : [2.3, 3.4, 4.4, 5.5, 6.6, 7.6];
    var anchorZ = mobile
      ? [-3.05, -3.8, -3.15, -4.3, -3.6, -4.15]
      : [-3.2, -4.6, -2.9, -5.2, -3.6, -5.8];
    var anchorSpeed = [2.9, 2.2, 3.3, 1.9, 2.6, 1.7];
    var anchorOpacity = [0.5, 0.44, 0.52, 0.4, 0.46, 0.42];
    var anchors = [];
    for (var i = 0; i < 6; i++) {
      var sector = sectorsData[i] || null;
      var id = (sector && sector.id) || ('sector-' + (i + 1));
      var ax = anchorX[i % anchorX.length];
      var az = anchorZ[i % anchorZ.length];
      var streamTex = rainStreamTexture(910 + i * 37);
      streamTex.offset.set(0, 0.11 + i * 0.137);
      var streamMat = new T.MeshBasicMaterial({
        map: streamTex,
        transparent: true,
        opacity: anchorOpacity[i],
        depthWrite: false,
        blending: T.AdditiveBlending,
        side: T.DoubleSide
      });
      var stream = new T.Mesh(anchorGeo, streamMat);
      stream.position.set(ax, 3.5, az);
      stream.rotation.y = Math.atan2(0.1 - ax, 13.6 - az);
      g.add(stream);

      var labelMat = new T.SpriteMaterial({
        map: rainLabelTexture(sector, i),
        transparent: true,
        depthWrite: false,
        opacity: 0
      });
      var label = new T.Sprite(labelMat);
      label.scale.set(1.75, 0.44, 1);
      label.position.set(ax + 0.3, 7.0, az);
      label.renderOrder = 3;
      label.visible = false;
      g.add(label);

      anchors.push({
        id: id,
        mesh: stream,
        mat: streamMat,
        tex: streamTex,
        label: label,
        labelMat: labelMat,
        baseX: ax,
        baseY: 3.5,
        baseZ: az,
        baseOpacity: anchorOpacity[i],
        speed: anchorSpeed[i],
        boost: 0,
        tint: new T.Color(0xffffff)
      });
    }

    // Deep glow behind the rain; the site's violet/cyan leaks in at the edges.
    var auraGreen = glowSprite(0x39ff9c, 28, 0.1);
    auraGreen.position.set(5.2, 3.2, -13.5);
    g.add(auraGreen);
    var auraViolet = glowSprite(C.violet, 20, 0.1);
    auraViolet.position.set(0.6, 5.4, -9.5);
    g.add(auraViolet);
    var auraCyan = glowSprite(C.cyan, 16, 0.075);
    auraCyan.position.set(9.8, 1.2, -8.5);
    g.add(auraCyan);

    // Faint drifting dust.
    var dustCount = mobile ? 80 : 180;
    var dustGeo = new T.BufferGeometry();
    var dustPos = cloudPositions(dustCount, 8.5, rnd);
    for (var d = 0; d < dustCount; d++) {
      dustPos[d * 3] = dustPos[d * 3] * 0.6 + 4.8;
      dustPos[d * 3 + 1] = dustPos[d * 3 + 1] * 0.55 + 3.2;
      dustPos[d * 3 + 2] = dustPos[d * 3 + 2] * 0.5 - 5.0;
    }
    dustGeo.setAttribute('position', new T.BufferAttribute(dustPos, 3));
    var dustMat = pointsMaterial(mobile ? 0.06 : 0.05, 0.24);
    dustMat.color = new T.Color(0x9fe8c8);
    var dust = new T.Points(dustGeo, dustMat);
    dust.renderOrder = 2;
    g.add(dust);

    var overhead = new T.PointLight(0x3ddc97, 1.4, 28, 2);
    overhead.position.set(5.2, 9.0, 0.5);
    g.add(overhead);

    var focusLevel = 0;
    var focusColor = new T.Color(0xffffff);
    var tintWork = new T.Color();

    return {
      group: g,
      hoverables: [],
      update: function (dt, t) {
        var focused = -1;
        for (var i = 0; i < anchors.length; i++) {
          if (state.focusSector && state.focusSector === anchors[i].id) { focused = i; break; }
        }
        focusLevel = approach(focusLevel, focused >= 0 ? 1 : 0, 4.5, dt);

        for (var j = 0; j < anchors.length; j++) {
          var a = anchors[j];
          a.boost = approach(a.boost, focused === j ? 1 : 0, 5.5, dt);
          var dim = focusLevel * (1 - a.boost);
          a.mat.opacity = clamp(
            a.baseOpacity + a.boost * (1 - a.baseOpacity) - dim * a.baseOpacity * 0.5,
            0.05, 1
          );
          a.labelMat.opacity = a.boost * 0.62;
          a.label.visible = a.labelMat.opacity > 0.02;
          a.mesh.position.set(
            a.baseX + a.boost * 0.06,
            a.baseY + a.boost * 0.24,
            a.baseZ + a.boost * 0.6
          );
          a.label.position.set(
            a.baseX + 0.3 + a.boost * 0.06,
            7.0 + a.boost * 0.24,
            a.baseZ + a.boost * 0.6
          );
          tintWork.copy(a.tint).lerp(focusColor, a.boost * 0.6);
          a.mat.color.copy(tintWork);
        }

        if (REDUCED) return;

        // Scroll: whole curtains move down, each at its own pace.
        for (var l = 0; l < layers.length; l++) {
          var L = layers[l];
          L.tex.offset.y += (L.speed * dt) / TILE;
          if (L.tex.offset.y >= 1) L.tex.offset.y -= Math.floor(L.tex.offset.y);
          L.mat.opacity = L.baseOpacity * (0.93 + 0.07 * Math.sin(t * 0.4 + L.phase));
        }
        for (var k = 0; k < anchors.length; k++) {
          var A = anchors[k];
          A.tex.offset.y += (A.speed * (1 + A.boost * 2.4) * dt) / TILE;
          if (A.tex.offset.y >= 1) A.tex.offset.y -= Math.floor(A.tex.offset.y);
        }
        auraGreen.material.opacity = 0.085 + Math.sin(t * 0.29) * 0.02;
        auraViolet.material.opacity = 0.09 + Math.sin(t * 0.23 + 1.1) * 0.02;
        auraCyan.material.opacity = 0.065 + Math.sin(t * 0.31 + 2.2) * 0.015;
        dust.rotation.y = t * 0.007;
        dustMat.opacity = 0.22 + Math.sin(t * 0.42) * 0.04;
      }
    };
  }

  /* --- 6.4 Stack · eight orbiting chips --------------------------------- */
  function buildStack() {
    var g = new T.Group();
    var mobile = isMobile();
    var items = [];
    var hoverables = [];
    var center = new T.Vector3(3.7, 2.8, -4.2);

    var hub = new T.Group();
    hub.position.copy(center);
    g.add(hub);

    var coreGeo = new T.IcosahedronGeometry(0.9, 1);
    hub.add(new T.LineSegments(
      new T.EdgesGeometry(coreGeo),
      new T.LineBasicMaterial({ color: C.cyanSoft, transparent: true, opacity: 0.5, depthWrite: false })
    ));
    var shell = new T.Mesh(
      new T.OctahedronGeometry(1.35, 0),
      new T.MeshBasicMaterial({ color: C.violet, wireframe: true, transparent: true, opacity: 0.2, depthWrite: false })
    );
    hub.add(shell);
    var hubGlow = glowSprite(C.cyan, 7, 0.18);
    hub.add(hubGlow);

    // orbit guide rings
    var guides = [];
    [{ r: 2.3, tilt: 0.85 }, { r: 2.65, tilt: 1.05 }, { r: 2.95, tilt: 1.25 }].forEach(function (cfg) {
      var geo = new T.TorusGeometry(cfg.r, 0.0045, 4, mobile ? 64 : 110);
      geo.rotateY(Math.PI / 2);
      var guide = new T.Mesh(geo, new T.MeshBasicMaterial({
        color: C.violet, transparent: true, opacity: 0.14, depthWrite: false
      }));
      guide.rotation.z = cfg.tilt - Math.PI / 2;
      guide.position.copy(center);
      g.add(guide);
      guides.push(guide);
    });

    // shared chip geometry
    var chipShape = roundedRectShape(1.5, 0.62, 0.16);
    var chipGeo = new T.ExtrudeGeometry(chipShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 1,
      curveSegments: 6
    });
    chipGeo.center();
    var chipEdgeGeo = new T.EdgesGeometry(chipGeo);

    for (var i = 0; i < 8; i++) {
      var stack = stacksData[i] || null;
      var tone = itemColor(stack, i);
      var chip = new T.Group();
      g.add(chip);

      var chipMat = new T.MeshStandardMaterial({
        color: C.panel,
        metalness: 0.62,
        roughness: 0.3,
        emissive: tone,
        emissiveIntensity: 0.09,
        transparent: true,
        opacity: 0.97
      });
      var body = new T.Mesh(chipGeo, chipMat);
      chip.add(body);

      var rimMat = new T.LineBasicMaterial({ color: tone, transparent: true, opacity: 0.5, depthWrite: false });
      chip.add(new T.LineSegments(chipEdgeGeo, rimMat));

      var labelMat = new T.MeshBasicMaterial({
        map: stackChipTexture(stack, i),
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        opacity: 0.92
      });
      var label = new T.Mesh(new T.PlaneGeometry(1.4, 0.56), labelMat);
      label.position.z = 0.045;
      chip.add(label);

      var glow = glowSprite(tone, 2.2, 0.07);
      glow.position.z = -0.12;
      chip.add(glow);

      body.userData.stackId = (stack && stack.id) || '';
      label.userData.stackId = (stack && stack.id) || '';
      hoverables.push(body, label);

      items.push({
        id: (stack && stack.id) || null,
        chip: chip,
        chipMat: chipMat, rimMat: rimMat, labelMat: labelMat, glowMat: glow.material,
        radius: 2.05 + (i % 4) * 0.28,
        tilt: 0.85 + (i % 3) * 0.2,
        phase: i * (Math.PI * 2 / 8) + (i % 2) * 0.35,
        speed: 0.18 + (i % 3) * 0.05,
        toneColor: new T.Color(tone),
        focus: 0, hover: 0,
        pos: new T.Vector3()
      });
    }

    var aura = glowSprite(C.violet, 18, 0.1);
    aura.position.set(3.7, 2.8, -10.5);
    g.add(aura);

    var keyLight = new T.PointLight(C.cyan, 2.0, 24, 2);
    keyLight.position.set(3.7, 6.0, 1.0);
    g.add(keyLight);
    var fillLight = new T.PointLight(C.violet, 1.3, 20, 2);
    fillLight.position.set(-1.2, 2.8, -3.0);
    g.add(fillLight);

    var sinT = Math.sin, cosT = Math.cos;
    var tmpColor = new T.Color();
    var signalColor = new T.Color(C.signal);
    var camLocal = new T.Vector3();

    return {
      group: g,
      hoverables: hoverables,
      update: function (dt, t) {
        hub.rotation.y += dt * 0.15;
        shell.rotation.y -= dt * 0.1;
        shell.rotation.x = Math.sin(t * 0.2) * 0.15;
        if (!REDUCED) {
          for (var q = 0; q < guides.length; q++) guides[q].rotation.z += dt * 0.015;
        }

        camLocal.copy(camera.position);
        camLocal.z -= g.position.z;

        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var wantFocus = (state.focusStack && state.focusStack === it.id) ? 1 : 0;
          var wantHover = (state.hover && state.hover.kind === 'stack' && state.hover.id === it.id) ? 1 : 0;
          it.focus = approach(it.focus, wantFocus, 5, dt);
          it.hover = approach(it.hover, wantHover, 9, dt);
          var level = Math.max(it.focus, it.hover);

          var angle = (REDUCED ? 0 : t * it.speed) + it.phase;
          var sinA = sinT(angle), cosA = cosT(angle);
          var bx = center.x + cosA * it.radius;
          var by = center.y + sinA * it.radius * sinT(it.tilt);
          var bz = center.z + sinA * it.radius * cosT(it.tilt);

          // ease forward toward the camera when focused
          var dirX = camLocal.x - bx;
          var dirY = camLocal.y - by;
          var dirZ = camLocal.z - bz;
          var len = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ) || 1;
          var forward = it.focus * 0.72 + it.hover * 0.2;

          it.chip.position.set(
            bx + (dirX / len) * forward,
            by + (dirY / len) * forward,
            bz + (dirZ / len) * forward
          );
          if (camera) {
            it.chip.lookAt(camera.position);
            it.chip.rotateZ(Math.sin(it.phase) * 0.05 + it.focus * 0.04);
          }
          it.chip.scale.setScalar(1 + level * 0.06);

          it.chipMat.emissiveIntensity = 0.07 + level * 0.42;
          it.rimMat.opacity = 0.42 + level * 0.5;
          it.labelMat.opacity = 0.86 + level * 0.14;
          it.glowMat.opacity = 0.05 + level * 0.2;
          tmpColor.copy(it.toneColor).lerp(signalColor, it.focus * 0.8);
          it.rimMat.color.copy(tmpColor);
          it.chipMat.emissive.copy(tmpColor);
        }
        if (!REDUCED) {
          hubGlow.material.opacity = 0.16 + Math.sin(t * 0.5) * 0.03;
          aura.material.opacity = 0.09 + Math.sin(t * 0.35) * 0.02;
        }
      }
    };
  }

  /* --- 6.5 Process · the pipeline --------------------------------------- */
  function buildProcess() {
    var g = new T.Group();
    var mobile = isMobile();
    var items = [];
    var stations = [];

    var floor = new T.Mesh(
      new T.PlaneGeometry(11, 16),
      new T.MeshStandardMaterial({ color: 0x050912, roughness: 0.9, metalness: 0.36 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(2.6, -0.02, -3.0);
    g.add(floor);

    // lane marks
    var lane = [];
    function seg(x1, z1, x2, z2) {
      lane.push(x1, 0.01, z1, x2, 0.01, z2);
    }
    seg(0.4, 3.3, 0.4, -9.6);
    seg(4.9, 3.3, 4.9, -9.6);
    for (var z = 3.0; z >= -9.2; z -= 1.55) seg(0.4, z, 4.9, z);
    var laneGeo = new T.BufferGeometry();
    laneGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(lane), 3));
    g.add(new T.LineSegments(laneGeo, new T.LineBasicMaterial({
      color: C.violet, transparent: true, opacity: 0.22, depthWrite: false
    })));

    var metalMat = new T.MeshStandardMaterial({ color: 0x141d33, roughness: 0.4, metalness: 0.75 });

    for (var i = 0; i < 6; i++) {
      var item = processData[i] || null;
      var tone = TONE_ORDER[i % 2 === 0 ? 1 : 0]; // alternate cyan / violet
      var zc = 1.5 - i * 1.75;
      var xc = 2.6 + Math.sin(i * 0.75) * 0.35;

      var station = new T.Group();
      station.position.set(xc, 0, zc);
      g.add(station);

      var pedestal = new T.Mesh(new T.CylinderGeometry(0.3, 0.42, 0.74, 6), metalMat);
      pedestal.position.y = 0.37;
      station.add(pedestal);

      var collarMat = new T.MeshBasicMaterial({
        color: tone, transparent: true, opacity: 0.6, depthWrite: false
      });
      var collar = new T.Mesh(new T.CylinderGeometry(0.42, 0.42, 0.05, 6), collarMat);
      collar.position.y = 0.76;
      station.add(collar);

      var ringGroup = new T.Group();
      ringGroup.position.y = 0.98;
      station.add(ringGroup);

      var ringMat = new T.MeshBasicMaterial({
        color: tone, transparent: true, opacity: 0.36, depthWrite: false
      });
      for (var k = 0; k < 3; k++) {
        var ring = new T.Mesh(
          new T.TorusGeometry(0.5 - k * 0.075, 0.03, 4, 6),
          ringMat
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = k * 0.24;
        ringGroup.add(ring);
      }

      var glow = glowSprite(tone, 1.5, 0.06);
      glow.position.y = 1.2;
      station.add(glow);

      var numMat = new T.SpriteMaterial({
        map: processPlateTexture(item, i),
        transparent: true, depthWrite: false, opacity: 0.62
      });
      var num = new T.Sprite(numMat);
      num.scale.set(0.66, 0.33, 1);
      num.position.set(0, 2.05, 0);
      station.add(num);

      stations.push({
        z: zc, x: xc, ringGroup: ringGroup, ringMat: ringMat,
        glowMat: glow.material, numMat: numMat,
        collarMat: collarMat, phase: i * 0.5, lit: 0
      });
    }

    // conduit: a smooth glowing line through the stations
    var curvePoints = [];
    curvePoints.push(new T.Vector3(2.5, 1.72, 3.4));
    for (var s = 0; s < stations.length; s++) {
      curvePoints.push(new T.Vector3(stations[s].x, 1.72, stations[s].z));
    }
    curvePoints.push(new T.Vector3(2.5, 1.72, -9.0));
    var curve = new T.CatmullRomCurve3(curvePoints);
    curve.updateArcLengths();
    var conduitMat = new T.MeshBasicMaterial({
      color: C.cyanSoft, transparent: true, opacity: 0.42,
      blending: T.AdditiveBlending, depthWrite: false
    });
    var conduit = new T.Mesh(
      new T.TubeGeometry(curve, mobile ? 48 : 96, 0.022, 6, false),
      conduitMat
    );
    g.add(conduit);

    // travelling pulse
    var pulse = new T.Group();
    pulse.add(glowSprite(C.signal, 1.5, 0.8));
    pulse.add(new T.Mesh(
      new T.SphereGeometry(0.05, 8, 6),
      new T.MeshBasicMaterial({ color: C.bone })
    ));
    g.add(pulse);

    var endGlow = glowSprite(C.cyan, 8, 0.12);
    endGlow.position.set(2.5, 1.6, -10.5);
    g.add(endGlow);

    var keyLight = new T.PointLight(C.cyan, 2.0, 26, 2);
    keyLight.position.set(2.4, 5.4, 2.0);
    g.add(keyLight);
    var violetLight = new T.PointLight(C.violet, 1.0, 22, 2);
    violetLight.position.set(-1.0, 2.4, -4.0);
    g.add(violetLight);

    var pulsePoint = new T.Vector3();
    var pulseSprite = pulse.children[0];

    return {
      group: g,
      hoverables: [],
      update: function (dt, t) {
        // 0.34 + [0,1) used to reach 1.34; getPointAt only accepts u in
        // [0,1], which crashed the render loop. sampleCurve wraps it.
        var phase = REDUCED ? 0.34 : 0.34 + ((t * 0.11) % 1);
        sampleCurve(curve, phase, pulsePoint);
        pulse.position.copy(pulsePoint);
        if (!REDUCED) pulseSprite.material.opacity = 0.66 + Math.sin(t * 3.4) * 0.12;

        for (var i = 0; i < stations.length; i++) {
          var st = stations[i];
          var target = clamp(1 - Math.abs(st.z - pulsePoint.z) / 1.15, 0, 1);
          st.lit = approach(st.lit, target, 7.5, dt);
          st.ringMat.opacity = 0.3 + st.lit * 0.62;
          st.glowMat.opacity = 0.05 + st.lit * 0.34;
          st.numMat.opacity = 0.55 + st.lit * 0.4;
          st.collarMat.opacity = 0.5 + st.lit * 0.45;
          st.ringGroup.rotation.y = (REDUCED ? 0 : t * 0.4) * (i % 2 ? -1 : 1) + i * 0.3;
        }
        if (!REDUCED) {
          conduitMat.opacity = 0.38 + Math.sin(t * 1.2) * 0.06;
          endGlow.material.opacity = 0.1 + Math.sin(t * 0.45) * 0.03;
        }
      }
    };
  }

  /* --- 6.6 Contact · the portal ----------------------------------------- */
  function buildContact() {
    var g = new T.Group();
    var mobile = isMobile();
    var rnd = seeded(313);

    var portal = new T.Group();
    portal.position.set(3.5, 3.35, -7.0);
    g.add(portal);

    var ringDefs = [
      { r: 3.8, tube: 0.012, color: C.violet, op: 0.24 },
      { r: 3.15, tube: 0.01, color: C.cyan, op: 0.2 },
      { r: 2.5, tube: 0.013, color: C.violetSoft, op: 0.17 },
      { r: 1.9, tube: 0.008, color: C.cyanSoft, op: 0.14 }
    ];
    var rings = [];
    ringDefs.forEach(function (cfg, i) {
      var ring = new T.Mesh(
        new T.TorusGeometry(cfg.r, cfg.tube, 6, mobile ? 80 : 150),
        new T.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: cfg.op, depthWrite: false })
      );
      ring.rotation.set(0.14 + i * 0.05, 0.1 - i * 0.03, i * 0.18);
      portal.add(ring);
      rings.push(ring);
    });

    // the one warm accent, very quiet
    var warmArc = new T.Mesh(
      new T.TorusGeometry(2.32, 0.009, 4, 26, Math.PI * 0.55),
      new T.MeshBasicMaterial({ color: C.signal, transparent: true, opacity: 0.45, depthWrite: false })
    );
    warmArc.rotation.set(0.2, 0, -0.5);
    portal.add(warmArc);

    var core = new T.Mesh(
      new T.OctahedronGeometry(0.55, 0),
      new T.MeshBasicMaterial({ color: C.cyanSoft, wireframe: true, transparent: true, opacity: 0.24, depthWrite: false })
    );
    portal.add(core);
    var coreGlow = glowSprite(C.cyan, 2.2, 0.16);
    portal.add(coreGlow);

    // particle halo behind the rings
    var haloCount = mobile ? 150 : 360;
    var haloPos = new Float32Array(haloCount * 3);
    var haloCol = new Float32Array(haloCount * 3);
    var haloA = new T.Color(C.violet);
    var haloB = new T.Color(C.cyan);
    var htmp = new T.Color();
    for (var i = 0; i < haloCount; i++) {
      var ang = rnd() * Math.PI * 2;
      var rad = 1.6 + rnd() * 3.9;
      haloPos[i * 3] = Math.cos(ang) * rad;
      haloPos[i * 3 + 1] = Math.sin(ang) * rad;
      haloPos[i * 3 + 2] = (rnd() - 0.5) * 0.9;
      htmp.copy(haloA).lerp(haloB, rnd());
      haloCol[i * 3] = htmp.r;
      haloCol[i * 3 + 1] = htmp.g;
      haloCol[i * 3 + 2] = htmp.b;
    }
    var haloGeo = new T.BufferGeometry();
    haloGeo.setAttribute('position', new T.BufferAttribute(haloPos, 3));
    haloGeo.setAttribute('color', new T.BufferAttribute(haloCol, 3));
    var haloMat = pointsMaterial(mobile ? 0.07 : 0.055, 0.5);
    haloMat.vertexColors = true;
    haloMat.color = new T.Color(0xffffff);
    var halo = new T.Points(haloGeo, haloMat);
    halo.renderOrder = 2;
    portal.add(halo);

    var auraA = glowSprite(C.violet, 17, 0.11);
    auraA.position.z = -1.6;
    portal.add(auraA);
    var auraB = glowSprite(C.cyan, 9, 0.08);
    auraB.position.z = -0.7;
    portal.add(auraB);

    // quiet floor reflection ring
    var floorRing = new T.Mesh(
      new T.RingGeometry(4.1, 4.14, mobile ? 48 : 80),
      new T.MeshBasicMaterial({ color: C.violet, transparent: true, opacity: 0.1, side: T.DoubleSide, depthWrite: false })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.set(3.5, 0.02, -7.0);
    g.add(floorRing);

    var keyLight = new T.PointLight(C.violet, 1.9, 30, 2);
    keyLight.position.set(3.5, 3.6, -0.5);
    g.add(keyLight);
    var fillLight = new T.PointLight(C.cyan, 1.0, 20, 2);
    fillLight.position.set(-0.8, 2.2, -5.0);
    g.add(fillLight);

    return {
      group: g,
      hoverables: [],
      update: function (dt, t) {
        if (!REDUCED) {
          portal.rotation.z = Math.sin(t * 0.08) * 0.06;
          portal.rotation.x = Math.sin(t * 0.11) * 0.025;
          for (var i = 0; i < rings.length; i++) {
            rings[i].rotation.z += dt * (0.018 + i * 0.008) * (i % 2 ? -1 : 1);
            rings[i].rotation.x += Math.sin(t * 0.15 + i) * dt * 0.01;
          }
          halo.rotation.z -= dt * 0.02;
          core.rotation.y += dt * 0.1;
          core.rotation.x -= dt * 0.06;
          warmArc.rotation.z += dt * 0.012;
          auraA.material.opacity = 0.1 + Math.sin(t * 0.25) * 0.02;
          coreGlow.material.opacity = 0.14 + Math.sin(t * 0.6) * 0.03;
        }
      }
    };
  }

  /* --- 6.7 Corridor dust ------------------------------------------------ */
  function buildCorridor() {
    var mobile = isMobile();
    var count = mobile ? 240 : 720;
    var rnd = seeded(71);
    var geo = new T.BufferGeometry();
    var pos = new Float32Array(count * 3);
    var col = new Float32Array(count * 3);
    var cA = new T.Color(C.violet);
    var cB = new T.Color(C.cyan);
    var cC = new T.Color(C.bone);
    var tmp = new T.Color();
    for (var i = 0; i < count; i++) {
      pos[i * 3] = (rnd() - 0.5) * 30;
      pos[i * 3 + 1] = rnd() * 16 - 2;
      pos[i * 3 + 2] = 20 - rnd() * (GAP * 6 + 70);
      var pick = rnd();
      tmp.copy(pick > 0.82 ? cC : (pick > 0.58 ? cB : cA)).multiplyScalar(0.5 + rnd() * 0.5);
      col[i * 3] = tmp.r;
      col[i * 3 + 1] = tmp.g;
      col[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    var mat = pointsMaterial(0.065, 0.4);
    mat.vertexColors = true;
    mat.color = new T.Color(0xffffff);
    var points = new T.Points(geo, mat);
    points.frustumCulled = false;
    scene.add(points);

    return {
      update: function (dt, t) {
        if (REDUCED) return;
        var arr = geo.attributes.position.array;
        for (var i = 0; i < count; i++) {
          arr[i * 3 + 1] += Math.sin(t * 0.3 + i * 0.7) * dt * 0.05;
          arr[i * 3] += Math.cos(t * 0.24 + i) * dt * 0.03;
        }
        geo.attributes.position.needsUpdate = true;
        mat.opacity = 0.36 + Math.sin(t * 0.5) * 0.05;
      }
    };
  }

  /* ------------------------------------------------------------------------
     7 · Scene, camera, lights
  ------------------------------------------------------------------------ */
  var scene = null;
  var camera = null;
  var renderer = null;
  var rooms = [];
  var corridor = null;
  var ready = false;
  var running = false;
  var lastFrame = 0;
  var time = 0;

  // camera keys: pos is the eye, look is the point it settles on
  var CAMS = [
    { pos: [0.10, 2.95, 12.40], look: [0.90, 3.00, -3.00] },   // 0 arrival
    { pos: [0.00, 3.90, -58.20], look: [0.20, 2.30, -76.00] },  // 1 model
    { pos: [0.10, 3.10, -130.50], look: [0.55, 2.55, -148.40] },// 2 capabilities
    { pos: [0.10, 3.30, -202.40], look: [0.65, 2.10, -220.30] },// 3 sectors
    { pos: [0.10, 3.10, -274.00], look: [0.80, 2.65, -292.10] },// 4 stack
    { pos: [0.20, 4.00, -346.30], look: [1.00, 1.80, -363.20] },// 5 process
    { pos: [0.10, 3.35, -418.50], look: [0.80, 3.05, -437.00] } // 6 contact
  ];

  // Mobile framing: subject anchor per room (world X and base-camera distance)
  // plus a per-room pull-back so wide arrangements do not clip in portrait.
  var MOB_SUBJECT_X = [4.74, 4.25, 4.35, 5.30, 3.7, 2.9, 3.5];
  var MOB_SUBJECT_D = [16.2, 18.0, 17.5, 19.2, 18.2, 17.1, 20.5];
  var MOB_PULL = [8.0, 9.0, 14.0, 11.5, 12.0, 9.0, 10.0];

  function init() {
    try {
      renderer = new T.WebGLRenderer({
        canvas: canvas,
        antialias: !COARSE,
        alpha: false,
        powerPreference: 'high-performance'
      });
    } catch (err) {
      renderer = null;
      noWebGL();
      return;
    }
    if (!renderer) { noWebGL(); return; }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile() ? 1.6 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    if ('outputColorSpace' in renderer && T.SRGBColorSpace) {
      renderer.outputColorSpace = T.SRGBColorSpace;
    } else if ('outputEncoding' in renderer && T.sRGBEncoding) {
      renderer.outputEncoding = T.sRGBEncoding;
    }
    if ('toneMapping' in renderer && T.ACESFilmicToneMapping !== undefined) {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
    }
    renderer.setClearColor(C.voidDark, 1);
    maxAniso = Math.min(8, (renderer.capabilities && renderer.capabilities.getMaxAnisotropy()) || 4);

    scene = new T.Scene();
    scene.background = new T.Color(C.voidDark);
    scene.fog = new T.Fog(C.voidDark, 15, 58);

    camera = new T.PerspectiveCamera(42, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 180);
    camera.position.set(0.1, 2.95, 12.4);

    // ambient lighting for the whole instrument panel
    scene.add(new T.HemisphereLight(0x5a6fd6, 0x04060f, 0.55));
    var key = new T.DirectionalLight(0xe6edff, 0.85);
    key.position.set(7, 12, 9);
    scene.add(key);
    var rim = new T.DirectionalLight(C.violet, 0.6);
    rim.position.set(-8, 5, -6);
    scene.add(rim);
    var fill = new T.DirectionalLight(C.cyan, 0.22);
    fill.position.set(6, -4, 4);
    scene.add(fill);

    TEX.glow = makeGlowTexture();
    TEX.dot = makeDotTexture();

    rooms = [
      buildArrival(),
      buildModel(),
      buildCapabilities(),
      buildSectors(),
      buildStack(),
      buildProcess(),
      buildContact()
    ];
    for (var i = 0; i < rooms.length; i++) {
      rooms[i].z = -GAP * i;
      rooms[i].group.position.z = rooms[i].z;
      scene.add(rooms[i].group);
    }
    scene.updateMatrixWorld(true);

    corridor = buildCorridor();
    bindInput();
    bindViewport();

    if (REDUCED) {
      scheduleStatic();
    } else {
      startLoop();
    }
    document.documentElement.classList.add('has-webgl');
    document.body.classList.add('has-webgl');
  }

  function renderFrame() {
    if (!renderer || !scene || !camera) return;
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      window.dispatchEvent(new CustomEvent('eneru:stage-ready'));
    }
  }

  /* ------------------------------------------------------------------------
     8 · Camera rig / room travel
  ------------------------------------------------------------------------ */
  function updateCamera(dt, t) {
    state.p = REDUCED
      ? clamp(state.pTarget, 0, CAMS.length - 1)
      : damp(clamp(state.p, 0, CAMS.length - 1), clamp(state.pTarget, 0, CAMS.length - 1), 4.2, dt);

    var p = clamp(state.p, 0, CAMS.length - 1);
    var i0 = Math.floor(p);
    var i1 = Math.min(CAMS.length - 1, i0 + 1);
    var f = smooth(p - i0);
    var a = CAMS[i0];
    var b = CAMS[i1];

    var px = lerp(a.pos[0], b.pos[0], f);
    var py = lerp(a.pos[1], b.pos[1], f);
    var pz = lerp(a.pos[2], b.pos[2], f);
    var lx = lerp(a.look[0], b.look[0], f);
    var ly = lerp(a.look[1], b.look[1], f);
    var lz = lerp(a.look[2], b.look[2], f);

    // small screens: recentre on the room subject, pull back and lift the
    // composition so the hero core sits in the upper-right, not under the
    // heading / buttons.
    var narrow = window.innerWidth < 760;
    var fov = narrow ? 49 : 40;
    if (narrow) {
      var pull = lerp(MOB_PULL[i0], MOB_PULL[i1], f);
      var aspect = window.innerWidth / Math.max(1, window.innerHeight);
      var subjX = lerp(MOB_SUBJECT_X[i0], MOB_SUBJECT_X[i1], f);
      var subjD = lerp(MOB_SUBJECT_D[i0], MOB_SUBJECT_D[i1], f) + pull;
      var halfW = Math.tan(fov * 0.5 * Math.PI / 180) * subjD * aspect;
      px += 0.5;
      py += 0.1;
      pz += pull;
      lx = subjX - 0.24 * halfW;   // subject lands around 62% of the width
      ly -= 2.8;                   // and comfortably above centre
    }
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    // drag-to-look, springs back on release
    state.dragX = REDUCED
      ? clamp(state.tDragX, -0.8, 0.8)
      : damp(state.dragX, clamp(state.tDragX, -0.8, 0.8), 6.5, dt);
    state.dragY = REDUCED
      ? clamp(state.tDragY, -0.65, 0.65)
      : damp(state.dragY, clamp(state.tDragY, -0.65, 0.65), 6.5, dt);

    // pointer parallax (mouse only, never in reduced motion)
    var parX = 0;
    var parY = 0;
    if (!REDUCED && !COARSE && !narrow) {
      parX = damp(state.pointerNX, state.pointerNX, 2.2, dt) * 0.34;
      parY = damp(state.pointerNY, state.pointerNY, 2.2, dt) * 0.22;
    }

    if (!REDUCED) {
      px += Math.sin(t * 0.47) * 0.055;
      py += Math.sin(t * 0.61 + 1.2) * 0.04;
    }

    camera.position.set(
      px + state.dragX * 1.35 + parX,
      py - state.dragY * 1.0 + parY,
      pz
    );
    camera.lookAt(
      lx + state.dragX * 2.3 + parX * 1.4,
      ly + state.dragY * 1.6 + parY * 1.1,
      lz
    );
  }

  function update(dt, t) {
    state.fit = approach(state.fit, state.fitTarget, 3.6, dt);
    updateCamera(dt, t);

    var camZ = camera.position.z;
    for (var i = 0; i < rooms.length; i++) {
      var room = rooms[i];
      var dist = Math.abs(room.group.position.z - camZ);
      var visible = dist < 48;
      if (room.group.visible !== visible) room.group.visible = visible;
      if (visible && room.update) room.update(dt, t);
    }
    if (corridor) corridor.update(dt, t);
  }

  /* ------------------------------------------------------------------------
     9 · Pointer input and picking
  ------------------------------------------------------------------------ */
  var raycaster = new T.Raycaster();
  var ndc = new T.Vector2();
  var lastRay = 0;
  var down = null;

  function currentRoom() {
    if (!rooms.length) return null;
    return rooms[clamp(Math.round(state.p), 0, rooms.length - 1)] || null;
  }

  function raycastAt(clientX, clientY) {
    if (!camera || !renderer) return null;
    var room = currentRoom();
    if (!room || !room.hoverables || !room.hoverables.length) return null;
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    var hits = raycaster.intersectObjects(room.hoverables, false);
    for (var i = 0; i < hits.length; i++) {
      if (hits[i].distance > 46) break;
      var ud = hits[i].object.userData;
      if (ud.capId) return { kind: 'capability', id: ud.capId };
      if (ud.stackId) return { kind: 'stack', id: ud.stackId };
      if (ud.sectorId) return { kind: 'sector', id: ud.sectorId };
    }
    return null;
  }

  function setHover(hit) {
    var same = state.hover && hit && state.hover.kind === hit.kind && state.hover.id === hit.id;
    var cleared = !state.hover && !hit;
    if (same || cleared) return;
    state.hover = hit;
    canvas.style.cursor = hit ? 'pointer' : '';
    if (REDUCED) scheduleStatic();
  }

  function emit(kind, id) {
    if (!id) return;
    window.dispatchEvent(new CustomEvent('eneru:' + kind, { detail: id }));
  }

  function overStage(e) {
    return e.target === canvas || e.target === document.body || e.target === document.documentElement;
  }

  function bindInput() {
    canvas.addEventListener('pointerdown', function (e) {
      if (e.target !== canvas) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      down = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, type: e.pointerType };
      state.moved = 0;
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        state.dragging = true;
        try {
          if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
        } catch (err) { /* capture is a nicety, not a requirement */ }
      }
    }, { passive: true });

    window.addEventListener('pointermove', function (e) {
      // Track movement for touch too, so a scroll that starts on the canvas
      // never counts as a tap-select on release.
      if (down && !state.dragging) {
        var tdx = e.clientX - down.x;
        var tdy = e.clientY - down.y;
        state.moved = Math.max(state.moved, Math.abs(tdx) + Math.abs(tdy));
      }
      if (down && state.dragging) {
        var dx = e.clientX - down.x;
        var dy = e.clientY - down.y;
        state.moved = Math.max(state.moved, Math.abs(dx) + Math.abs(dy));
        if (state.moved > 7) {
          state.tDragX = clamp(-dx / Math.max(1, window.innerWidth) * 1.5, -0.8, 0.8);
          state.tDragY = clamp(dy / Math.max(1, window.innerHeight) * 1.15, -0.65, 0.65);
          if (REDUCED) scheduleStatic();
        }
        return;
      }

      var onStage = overStage(e);
      if (e.pointerType === 'mouse' && !REDUCED) {
        if (onStage) {
          state.pointerNX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
          state.pointerNY = -(e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        } else {
          state.pointerNX = 0;
          state.pointerNY = 0;
        }
      }

      if (!onStage) {
        if (state.hover) setHover(null);
        return;
      }
      if (e.pointerType !== 'mouse') return;
      var now = performance.now();
      if (now - lastRay < 55) return;
      lastRay = now;
      setHover(raycastAt(e.clientX, e.clientY));
    }, { passive: true });

    window.addEventListener('pointerup', function (e) {
      if (!down) return;
      var wasDrag = state.moved > 9;
      var elapsed = Date.now() - down.t;
      if (state.dragging) {
        try {
          if (canvas.releasePointerCapture) canvas.releasePointerCapture(down.id);
        } catch (err) { /* already released */ }
      }
      state.dragging = false;
      state.moved = 0;
      state.tDragX = 0;
      state.tDragY = 0;
      var isClick = down.id === e.pointerId && !wasDrag && elapsed < 800;
      down = null;
      if (isClick) {
        var hit = raycastAt(e.clientX, e.clientY);
        if (hit) emit(hit.kind, hit.id);
      }
      if (REDUCED) scheduleStatic();
    }, { passive: true });

    window.addEventListener('pointercancel', function () {
      if (!down) return;
      if (state.dragging) {
        try {
          if (canvas.releasePointerCapture) canvas.releasePointerCapture(down.id);
        } catch (err) { /* ignore */ }
      }
      down = null;
      state.dragging = false;
      state.moved = 0;
      state.tDragX = 0;
      state.tDragY = 0;
      if (REDUCED) scheduleStatic();
    }, { passive: true });

    canvas.addEventListener('pointerleave', function () {
      if (state.dragging) return;
      if (state.hover) setHover(null);
      state.pointerNX = 0;
      state.pointerNY = 0;
      if (REDUCED) scheduleStatic();
    }, { passive: true });
  }

  /* ------------------------------------------------------------------------
     10 · Viewport, visibility and the loop
  ------------------------------------------------------------------------ */
  function bindViewport() {
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        running = false;
        return;
      }
      if (!renderer) return;
      if (REDUCED) scheduleStatic();
      else {
        lastFrame = performance.now();
        startLoop();
      }
    });
    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault();
      running = false;
      noWebGL();
    }, false);
  }

  function onResize() {
    if (!renderer || !camera) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile() ? 1.6 : 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    if (REDUCED) scheduleStatic();
  }

  function startLoop() {
    if (running || REDUCED || !renderer) return;
    running = true;
    lastFrame = performance.now();
    requestAnimationFrame(tick);
  }

  // One bad object update must never freeze the site again: the frame is
  // wrapped, the error is reported once, and the RAF loop is always re-armed.
  var frameWarned = false;
  function warnFrame(err) {
    if (frameWarned) return;
    frameWarned = true;
    if (window.console && console.warn) {
      console.warn(
        'Eneru 3D stage: a frame update failed, the loop is still running:',
        err && err.message ? err.message : err
      );
    }
  }

  function tick(now) {
    if (!running) return;
    if (document.hidden) {
      running = false;
      return;
    }
    var dt = Math.min(0.05, Math.max(0.0001, (now - lastFrame) / 1000));
    lastFrame = now;
    time += dt;
    try {
      update(dt, time);
    } catch (err) {
      warnFrame(err);
    }
    try {
      renderFrame();
    } catch (err) {
      warnFrame(err);
    }
    requestAnimationFrame(tick);
  }

  var staticQueued = false;
  function scheduleStatic() {
    if (!REDUCED || !renderer || staticQueued) return;
    staticQueued = true;
    requestAnimationFrame(function () {
      staticQueued = false;
      if (!renderer) return;
      try {
        update(0, 0);
      } catch (err) {
        warnFrame(err);
      }
      try {
        renderFrame();
      } catch (err) {
        warnFrame(err);
      }
    });
  }

  /* ------------------------------------------------------------------------
     11 · Boot — wait briefly for the brand fonts used by CanvasTextures
  ------------------------------------------------------------------------ */
  var started = false;
  function start() {
    if (started) return;
    started = true;
    try {
      init();
    } catch (err) {
      noWebGL();
      if (window.console && console.warn) {
        console.warn('Eneru 3D stage unavailable:', err && err.message ? err.message : err);
      }
    }
  }

  if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    var fontTimer = setTimeout(start, 1400);
    document.fonts.ready.then(function () {
      clearTimeout(fontTimer);
      start();
    }).catch(function () {
      clearTimeout(fontTimer);
      start();
    });
  } else {
    start();
  }

  // expose the real API (the early stubs above covered the pre-init window)
  window.EneruStage = api;
})();
