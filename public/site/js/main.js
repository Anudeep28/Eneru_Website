/* ==========================================================================
   Eneru — interface behaviour
   Renders the lists from js/data.js, drives the chapters, the model-fit
   scrubber, the dialogs, the tour and the enquiry form, and talks to the 3D
   stage through the small API exposed by js/stage.js.
   ========================================================================== */
(function () {
  'use strict';

  var DATA = window.ENERU_DATA || { capabilities: [], stacks: [], sectors: [], process: [] };
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var stage = function () { return window.EneruStage; };
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /* ------------------------------------------------------------------------
     Populate lists
  ------------------------------------------------------------------------ */
  function buildCapabilities() {
    var chips = $('#capability-chips');
    if (chips) {
      chips.innerHTML = DATA.capabilities.map(function (c) {
        return '<button type="button" class="chip" data-capability="' + c.id + '" aria-haspopup="dialog">' +
          '<span>' + c.num + ' · ' + c.family + '</span><b>' + c.short + '</b></button>';
      }).join('');
    }
    var footer = $('#footer-capabilities');
    if (footer) {
      footer.innerHTML = DATA.capabilities.map(function (c) {
        return '<button type="button" data-capability="' + c.id + '">' + c.name + '</button>';
      }).join('');
    }
  }

  function buildSectors() {
    var list = $('#sector-list');
    if (!list) return;
    list.innerHTML = DATA.sectors.map(function (s, i) {
      return '<li><button type="button" class="sector-row" data-sector="' + s.id + '">' +
        '<span class="num">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="name">' + s.name + '<span class="note">' + s.note + '</span></span>' +
        '<span class="mark" aria-hidden="true"></span></button></li>';
    }).join('');
  }

  function buildStacks() {
    var grid = $('#stack-grid');
    if (!grid) return;
    grid.innerHTML = DATA.stacks.map(function (s) {
      return '<li><button type="button" class="stack" data-stack="' + s.id + '" style="--stack-tone:' + s.tone + '" aria-haspopup="dialog">' +
        '<code>' + s.code + '</code><small>' + s.name + '</small></button></li>';
    }).join('');
  }

  function buildProcess() {
    var steps = $('#process-steps');
    if (!steps) return;
    steps.innerHTML = DATA.process.map(function (s) {
      return '<li><span class="num">' + s.num + '</span><div><strong>' + s.title + '</strong><p>' + s.text + '</p></div></li>';
    }).join('');
  }

  function buildContact() {
    var c = DATA.contact || {};
    if (c.email) {
      $$('[data-contact-email]').forEach(function (el) {
        el.textContent = c.email;
        if (el.tagName === 'A') el.setAttribute('href', 'mailto:' + c.email);
      });
      var mail = $('#mail-link');
      if (mail) mail.setAttribute('href', 'mailto:' + c.email);
    }
    if (c.site) {
      $$('[data-contact-site]').forEach(function (el) {
        el.textContent = c.site;
        if (el.tagName === 'A') el.setAttribute('href', c.siteUrl || ('https://' + c.site));
      });
    }
    var disclosure = $('#disclosure-text');
    if (disclosure && DATA.disclosure) disclosure.textContent = DATA.disclosure;
    var inlineQuote = $('#quote-inline');
    if (inlineQuote && DATA.quote) inlineQuote.textContent = '“' + DATA.quote.line + '”';
    var author = $('#quote-author');
    if (author && DATA.quote) author.textContent = DATA.quote.author;
  }

  /* ------------------------------------------------------------------------
     Capability dialog
  ------------------------------------------------------------------------ */
  var capabilityModal = $('#capability-modal');
  var lastFocus = null;
  var currentCapability = null;

  function openCapability(id) {
    var c = DATA.capabilities.find(function (x) { return x.id === id; });
    if (!c || !capabilityModal) return;
    lastFocus = document.activeElement;
    currentCapability = c.id;

    $('#cap-index').textContent = c.num;
    $('#cap-kicker').textContent = 'Capability specification · ' + c.family;
    $('#cap-name').textContent = c.name;
    $('#cap-claim').textContent = c.claim;
    $('#cap-desc').textContent = c.description;
    $('#cap-family').textContent = c.family;
    $('#cap-plate-name').textContent = c.short;
    $('#cap-plate-spec').textContent = c.specs[0][0] + ' · ' + c.specs[0][1] + '\n' + c.specs[2][0] + ' · ' + c.specs[2][1];
    $('#cap-apps').textContent = c.applications;
    $('#cap-tags').innerHTML = c.tags.map(function (t) { return '<span>' + t + '</span>'; }).join('');
    $('#cap-specs').innerHTML = c.specs.map(function (row) {
      return '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd></div>';
    }).join('');
    $('#cap-media').style.setProperty('--cap-tone', c.tone);

    if (typeof capabilityModal.showModal === 'function') {
      if (!capabilityModal.open) capabilityModal.showModal();
    } else {
      capabilityModal.setAttribute('open', '');
    }
    document.body.classList.add('modal-open');
    $$('.chip').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-capability') === id);
    });
    if (stage() && stage().focusCapability) stage().focusCapability(id);
  }

  function closeCapability() {
    if (!capabilityModal) return;
    if (capabilityModal.open) capabilityModal.close(); else capabilityModal.removeAttribute('open');
    document.body.classList.remove('modal-open');
    $$('.chip').forEach(function (el) { el.classList.remove('is-active'); });
    if (stage() && stage().focusCapability) stage().focusCapability(null);
    currentCapability = null;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* ------------------------------------------------------------------------
     Stack dialog
  ------------------------------------------------------------------------ */
  var stackModal = $('#stack-modal');

  function openStack(id) {
    var s = DATA.stacks.find(function (x) { return x.id === id; });
    if (!s || !stackModal) return;
    lastFocus = document.activeElement;
    $('#st-code').textContent = s.code;
    $('#st-name').textContent = s.name;
    $('#st-body').textContent = s.body;
    $('#st-note').textContent = s.note;
    if (typeof stackModal.showModal === 'function') {
      if (!stackModal.open) stackModal.showModal();
    } else {
      stackModal.setAttribute('open', '');
    }
    document.body.classList.add('modal-open');
    $$('.stack').forEach(function (el) {
      el.classList.toggle('is-active', el.getAttribute('data-stack') === id);
    });
    if (stage() && stage().focusStack) stage().focusStack(id);
  }

  function closeStack() {
    if (!stackModal) return;
    if (stackModal.open) stackModal.close(); else stackModal.removeAttribute('open');
    document.body.classList.remove('modal-open');
    $$('.stack').forEach(function (el) { el.classList.remove('is-active'); });
    if (stage() && stage().focusStack) stage().focusStack(null);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* ------------------------------------------------------------------------
     Chapter 2 — three estimates for the same next build
  ------------------------------------------------------------------------ */
  var estimateData = (DATA && DATA.estimateExample) || { projects: [], models: [] };

  var estimate = {
    index: 0,
    chart: $('#estimate-chart'),
    tabs: $('#estimate-tabs'),
    name: $('#estimate-name'),
    line: $('#estimate-line'),
    desc: $('#estimate-desc'),
    use: $('#estimate-use'),
    play: $('#estimate-play'),
    playing: false,
    timer: 0
  };

  function chartText(x, y, value, cls, anchor, fill) {
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" class="' + cls + '" text-anchor="' + (anchor || 'middle') + '"' +
      (fill ? ' fill="' + fill + '"' : '') + '>' + value + '</text>';
  }

  function renderEstimateChart(model) {
    if (!estimate.chart) return;
    var projects = estimateData.projects || [];
    if (!projects.length) return;

    var W = 560;
    var H = 288;
    var padL = 36;
    var padR = 16;
    var padT = 26;
    var padB = 42;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var slots = projects.length + 1;
    var maxW = Math.max(10, Math.ceil(Math.max.apply(null, projects.concat([model.prediction])) + 1));
    var slotW = plotW / slots;
    var barW = Math.min(24, slotW * 0.44);
    var tone = model.tone;
    var baseline = padT + plotH;

    function xFor(i) { return padL + slotW * i + slotW / 2; }
    function yFor(v) { return padT + plotH * (1 - v / maxW); }

    var svg = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' +
      escapeHtml('Twelve past builds in weeks, with the ' + model.name + ' shown against them and its estimate for the next build') + '">'];

    for (var g = 0; g <= maxW; g += 2) {
      var gy = yFor(g);
      svg.push('<line class="chart-grid" x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '"/>');
      svg.push(chartText(padL - 9, gy + 3.4, g, 'chart-axis', 'end'));
    }
    svg.push('<text class="chart-axis" x="' + padL + '" y="' + (padT - 12) + '">weeks per build</text>');

    projects.forEach(function (weeks, i) {
      var x = xFor(i) - barW / 2;
      var y = yFor(weeks);
      svg.push('<rect class="chart-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) +
        '" height="' + (baseline - y).toFixed(1) + '" rx="2"><title>Build ' + (i + 1) + ': ' + weeks.toFixed(1) + ' weeks</title></rect>');
    });

    var nextX = xFor(projects.length);
    svg.push('<line class="chart-divider" x1="' + (nextX - slotW / 2).toFixed(1) + '" y1="' + padT + '" x2="' + (nextX - slotW / 2).toFixed(1) + '" y2="' + baseline + '"/>');
    svg.push(chartText(nextX, baseline + 18, 'next build', 'chart-axis'));
    svg.push(chartText(xFor(0), baseline + 18, 'past builds', 'chart-axis', 'start'));

    var points = [];
    for (var p = 0; p < projects.length; p += 1) {
      var vy = model.id === 'average'
        ? model.prediction
        : model.id === 'line-item'
          ? projects[p] * (model.offsets ? model.offsets[p] : 1)
          : projects[p];
      points.push([xFor(p), yFor(vy)]);
    }

    if (model.id === 'average') {
      svg.push('<line class="chart-model-line chart-model-line--flat" stroke="' + tone + '" x1="' + padL + '" y1="' + yFor(model.prediction).toFixed(1) +
        '" x2="' + (nextX + slotW / 2 - 4).toFixed(1) + '" y2="' + yFor(model.prediction).toFixed(1) + '"/>');
      svg.push(chartText(padL + 6, yFor(model.prediction) - 7, model.prediction.toFixed(1) + 'w — every build', 'chart-label', 'start', tone));
    } else {
      svg.push('<polyline class="chart-model-line" fill="none" stroke="' + tone + '" points="' +
        points.map(function (pt) { return pt[0].toFixed(1) + ',' + pt[1].toFixed(1); }).join(' ') + '"/>');
      points.forEach(function (pt) {
        svg.push('<circle class="chart-model-dot" cx="' + pt[0].toFixed(1) + '" cy="' + pt[1].toFixed(1) + '" r="2.7" fill="' + tone + '"/>');
      });
    }

    if (model.range) {
      var yTop = yFor(model.range[1]);
      var yBottom = yFor(model.range[0]);
      svg.push('<rect class="chart-range" x="' + (nextX - slotW * 0.34).toFixed(1) + '" y="' + yTop.toFixed(1) +
        '" width="' + (slotW * 0.68).toFixed(1) + '" height="' + (yBottom - yTop).toFixed(1) + '" rx="3" fill="' + tone + '"/>');
      svg.push(chartText(nextX + slotW * 0.4, yTop + 4, model.range[1].toFixed(1), 'chart-axis', 'start'));
      svg.push(chartText(nextX + slotW * 0.4, yBottom + 4, model.range[0].toFixed(1), 'chart-axis', 'start'));
    }

    var nextY = yFor(model.prediction);
    svg.push('<line class="chart-drop" x1="' + nextX.toFixed(1) + '" y1="' + nextY.toFixed(1) + '" x2="' + nextX.toFixed(1) + '" y2="' + baseline + '" stroke="' + tone + '"/>');
    svg.push('<circle class="chart-next-dot" cx="' + nextX.toFixed(1) + '" cy="' + nextY.toFixed(1) + '" r="4.2" fill="' + tone + '"/>');
    svg.push(chartText(nextX, nextY - 10, model.prediction.toFixed(1) + 'w', 'chart-label', 'middle', tone));
    svg.push(chartText(nextX, baseline + 32, '?', 'chart-question'));

    svg.push('</svg>');
    estimate.chart.innerHTML = svg.join('');
  }

  var estimateIndex = 0;

  function selectEstimate(index, notifyStage) {
    var models = estimateData.models || [];
    if (!models.length) return;
    estimateIndex = Math.max(0, Math.min(models.length - 1, index));
    var model = models[estimateIndex];

    if (estimate.name) estimate.name.textContent = model.name;
    if (estimate.line) estimate.line.textContent = model.line;
    if (estimate.desc) estimate.desc.textContent = model.desc;
    if (estimate.use) estimate.use.textContent = model.use;
    renderEstimateChart(model);

    if (estimate.tabs) {
      $$('[data-estimate]', estimate.tabs).forEach(function (button) {
        var on = Number(button.getAttribute('data-estimate')) === estimateIndex;
        button.setAttribute('aria-selected', on ? 'true' : 'false');
        button.classList.toggle('is-active', on);
      });
    }

    if (notifyStage !== false && stage()) {
      if (stage().setModel) stage().setModel(estimateIndex);
      else if (stage().setFit) stage().setFit(estimateIndex / 2);
    }
  }

  function stopEstimatePlay() {
    estimate.playing = false;
    if (estimate.timer) window.clearInterval(estimate.timer);
    estimate.timer = 0;
    if (estimate.play) {
      estimate.play.innerHTML = 'Cycle models <span aria-hidden="true">▶</span>';
      estimate.play.setAttribute('aria-pressed', 'false');
    }
  }

  function startEstimatePlay() {
    if (!estimateData.models || !estimateData.models.length) return;
    stopEstimatePlay();
    estimate.playing = true;
    if (estimate.play) {
      estimate.play.innerHTML = 'Stop <span aria-hidden="true">◼</span>';
      estimate.play.setAttribute('aria-pressed', 'true');
    }
    estimate.timer = window.setInterval(function () {
      selectEstimate((estimateIndex + 1) % estimateData.models.length);
    }, reduceMotion ? 6000 : 4600);
  }

  function initEstimate() {
    if (!estimateData.models || !estimateData.models.length) return;

    if (estimate.tabs) {
      estimate.tabs.innerHTML = estimateData.models.map(function (model, index) {
        return '<button type="button" class="estimate__tab" role="tab" data-estimate="' + index + '" ' +
          'aria-selected="false" aria-controls="estimate-panel" style="--tone:' + model.tone + '">' +
          '<span class="estimate__tab-num">0' + (index + 1) + '</span><span class="estimate__tab-name">' + model.short + '</span></button>';
      }).join('');
      estimate.tabs.addEventListener('click', function (e) {
        var button = e.target.closest('[data-estimate]');
        if (!button) return;
        stopEstimatePlay();
        selectEstimate(Number(button.getAttribute('data-estimate')));
      });
      estimate.tabs.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        stopEstimatePlay();
        var next = (estimateIndex + (e.key === 'ArrowRight' ? 1 : -1) + estimateData.models.length) % estimateData.models.length;
        selectEstimate(next);
        var active = $('[data-estimate="' + next + '"]', estimate.tabs);
        if (active) active.focus();
      });
    }

    if (estimate.play) {
      estimate.play.addEventListener('click', function () {
        if (estimate.playing) stopEstimatePlay(); else startEstimatePlay();
      });
    }

    selectEstimate(0, false);
  }

  /* ------------------------------------------------------------------------
     Rooms, scroll, rail, tour
  ------------------------------------------------------------------------ */
  var sections = $$('.chapter');
  var railLinks = $$('.rail__list a');
  var navLinks = $$('[data-nav]');
  var progressBar = $('#rail-progress');
  var currentRoom = -1;

  function setRoom(i) {
    if (i === currentRoom) return;
    currentRoom = i;
    document.body.setAttribute('data-room', String(i));
    railLinks.forEach(function (a) {
      if (Number(a.getAttribute('data-nav')) === i) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    navLinks.forEach(function (a) {
      if (Number(a.getAttribute('data-nav')) === i) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    sections.forEach(function (s) {
      s.classList.toggle('is-active', Number(s.getAttribute('data-room')) === i);
    });
    if (stage() && stage().setRoom) stage().setRoom(i);
  }

  var HEADER_INSET = 104;

  function roomTop(index) {
    var el = sections[index];
    if (!el) return null;
    var centered = el.offsetTop + el.offsetHeight / 2 - window.innerHeight / 2;
    var top;
    /* Chapters much taller than the viewport look wrong when centred
       (the heading slides under the fixed header), so align their heading
       just below the header instead. Chapters that only just overflow are
       still centred — that reads better. */
    if (el.offsetHeight > window.innerHeight + 120) {
      var heading = el.querySelector('h1, h2');
      var headingTop = heading
        ? heading.getBoundingClientRect().top + window.scrollY
        : el.offsetTop;
      top = Math.max(0, headingTop - HEADER_INSET);
    } else {
      top = Math.max(0, centered);
    }
    /* A few pixels of scroll would hide the kicker under the fixed topbar;
       prefer the very top of the page in that case. */
    if (top > 0 && top < 90) top = 0;
    return top;
  }

  function goToRoom(index) {
    var top = roomTop(index);
    if (top === null) return;
    window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
    if (stage() && stage().jumpToRoom) stage().jumpToRoom(index, false);
  }

  function initRooms() {
    if (!sections.length) return;
    setRoom(0);
    if ('IntersectionObserver' in window) {
      var observer = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) setRoom(Number(entry.target.getAttribute('data-room')));
        });
      }, { rootMargin: '-48% 0px -48% 0px', threshold: 0 });
      sections.forEach(function (s) { observer.observe(s); });
    }
    window.addEventListener('scroll', function () {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (progressBar) progressBar.style.height = (p * 100).toFixed(2) + '%';
      var topbar = $('#topbar');
      if (topbar) topbar.classList.toggle('is-scrolled', window.scrollY > 40);
    }, { passive: true });
  }

  /* Auto-advancing presentation tour: a chapter every few seconds. */
  var tour = { timer: 0, active: false, index: 0 };

  function stopTour() {
    if (!tour.active) return;
    tour.active = false;
    if (tour.timer) window.clearTimeout(tour.timer);
    tour.timer = 0;
    var btn = $('#tour-play');
    if (btn) {
      btn.innerHTML = 'Play the tour <span aria-hidden="true">▶</span>';
      btn.setAttribute('aria-pressed', 'false');
    }
    document.body.classList.remove('is-touring');
  }

  function tourStep() {
    if (!tour.active) return;
    if (tour.index >= sections.length - 1) { stopTour(); return; }
    tour.index += 1;
    goToRoom(tour.index);
    tour.timer = window.setTimeout(tourStep, reduceMotion ? 6000 : 11000);
  }

  function startTour() {
    var btn = $('#tour-play');
    if (btn) {
      btn.innerHTML = 'Stop the tour <span aria-hidden="true">◼</span>';
      btn.setAttribute('aria-pressed', 'true');
    }
    tour.active = true;
    tour.index = 0;
    document.body.classList.add('is-touring');
    goToRoom(0);
    tour.timer = window.setTimeout(tourStep, reduceMotion ? 6000 : 11000);
  }

  function initTour() {
    var btn = $('#tour-play');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (tour.active) stopTour(); else startTour();
    });
    ['wheel', 'touchmove', 'keydown'].forEach(function (type) {
      window.addEventListener(type, function (e) {
        if (!tour.active) return;
        if (type === 'keydown' && e.key === 'Escape') { e.preventDefault(); stopTour(); return; }
        if (type === 'keydown' && e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName || '')) return;
        stopTour();
      }, { passive: type !== 'keydown' });
    });
    document.addEventListener('click', function (e) {
      if (!tour.active) return;
      if (e.target.closest('#tour-play')) return;
      stopTour();
    });
  }

  /* ------------------------------------------------------------------------
     Anchors and keys
  ------------------------------------------------------------------------ */
  function initAnchors() {
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var link = e.target.closest('a[href^="#"]');
      if (!link) return;
      var id = link.getAttribute('href').slice(1);
      if (!id) return;
      var el = document.getElementById(id);
      if (!el || !el.classList.contains('chapter')) return;
      e.preventDefault();
      var idx = sections.indexOf(el);
      if (idx > -1) goToRoom(idx);
      if (window.history && window.history.replaceState) window.history.replaceState(null, '', '#' + id);
    });
  }

  function initKeys() {
    window.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.body.classList.contains('modal-open') && e.key !== 'Escape') return;

      if (['ArrowDown', 'ArrowRight', 'PageDown'].indexOf(e.key) > -1) {
        e.preventDefault();
        goToRoom(Math.min(sections.length - 1, currentRoom + 1));
      } else if (['ArrowUp', 'ArrowLeft', 'PageUp'].indexOf(e.key) > -1) {
        e.preventDefault();
        goToRoom(Math.max(0, currentRoom - 1));
      } else if (e.key === 'Escape') {
        if (capabilityModal && capabilityModal.open) closeCapability();
        if (stackModal && stackModal.open) closeStack();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Menu
  ------------------------------------------------------------------------ */
  function initMenu() {
    var toggle = $('#menu-toggle');
    var menu = $('#mobile-menu');
    if (!toggle || !menu) return;
    menu.classList.add('is-open');

    function setOpen(open) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      if (open) {
        menu.hidden = false;
        requestAnimationFrame(function () { menu.classList.add('is-open'); });
      } else {
        menu.classList.remove('is-open');
        window.setTimeout(function () { if (toggle.getAttribute('aria-expanded') !== 'true') menu.hidden = true; }, 280);
      }
      document.body.classList.toggle('menu-open', open);
      if (open) {
        var first = menu.querySelector('a');
        if (first) first.focus({ preventScroll: true });
      }
    }

    setOpen(false);
    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });
    $$('#mobile-menu a').forEach(function (a) {
      a.addEventListener('click', function () { setOpen(false); });
    });
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        setOpen(false);
        toggle.focus();
      }
    });
  }

  /* ------------------------------------------------------------------------
     Enquiry form
  ------------------------------------------------------------------------ */
  function initForm() {
    var form = $('#enquiry');
    if (!form) return;
    var note = $('#form-note');
    var mail = $('#mail-link');
    var email = (DATA.contact && DATA.contact.email) || 'bhagyashree@eneruopc.in';

    function values() {
      return {
        name: ($('#f-name').value || '').trim(),
        company: ($('#f-company').value || '').trim(),
        email: ($('#f-email').value || '').trim(),
        phone: ($('#f-phone').value || '').trim(),
        interest: $('#f-interest').value,
        data: $('#f-data').value,
        message: ($('#f-message').value || '').trim()
      };
    }

    function compose(v) {
      return [
        'New enquiry for Eneru',
        '',
        'Name: ' + v.name,
        v.company ? 'Company: ' + v.company : '',
        'Email: ' + v.email,
        v.phone ? 'Phone: ' + v.phone : '',
        'Capability: ' + (v.interest || 'not specified'),
        'Data: ' + (v.data || 'not specified'),
        '',
        'The problem:',
        v.message,
        '',
        'Sent from eneruopc.in'
      ].filter(Boolean).join('\n');
    }

    function mailto(v) {
      return 'mailto:' + email +
        '?subject=' + encodeURIComponent('Enquiry — ' + (v.interest || 'Eneru')) +
        '&body=' + encodeURIComponent(compose(v));
    }

    function refresh() {
      if (mail) mail.setAttribute('href', mailto(values()));
    }

    function validate(v) {
      var ok = true;
      [
        ['#f-name', v.name.length > 1],
        ['#f-email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email)],
        ['#f-message', v.message.length > 4]
      ].forEach(function (pair) {
        var field = document.querySelector(pair[0]);
        if (!field) return;
        var wrap = field.closest('.field');
        if (wrap) wrap.classList.toggle('has-error', !pair[1]);
        if (!pair[1]) ok = false;
      });
      return ok;
    }

    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);
    refresh();

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = values();
      if (!validate(v)) {
        note.textContent = 'Add your name, a valid email and a line about the problem.';
        note.className = 'form-note is-error';
        var firstError = form.querySelector('.field.has-error input, .field.has-error textarea');
        if (firstError) firstError.focus();
        return;
      }
      window.location.href = mailto(v);
      note.className = 'form-note is-ok';
      note.innerHTML = 'Your email app should open with the enquiry written. If it does not, write to <a href="mailto:' + email + '">' + email + '</a> directly.';
    });
  }

  /* ------------------------------------------------------------------------
     Wiring
  ------------------------------------------------------------------------ */
  function initEvents() {
    document.addEventListener('click', function (e) {
      var cap = e.target.closest('[data-capability]');
      if (cap) { openCapability(cap.getAttribute('data-capability')); return; }
      var st = e.target.closest('[data-stack]');
      if (st) { openStack(st.getAttribute('data-stack')); return; }
      var sector = e.target.closest('[data-sector]');
      if (sector) {
        var id = sector.getAttribute('data-sector');
        var wasActive = sector.classList.contains('is-active');
        $$('[data-sector]').forEach(function (el) { el.classList.remove('is-active'); });
        sector.classList.toggle('is-active', !wasActive);
        if (stage() && stage().focusSector) stage().focusSector(wasActive ? null : id);
      }
    });

    if (capabilityModal) {
      $('#cap-close').addEventListener('click', closeCapability);
      capabilityModal.addEventListener('click', function (e) {
        if (e.target === capabilityModal) closeCapability();
      });
      capabilityModal.addEventListener('close', function () {
        document.body.classList.remove('modal-open');
        $$('.chip').forEach(function (el) { el.classList.remove('is-active'); });
        if (stage() && stage().focusCapability) stage().focusCapability(null);
      });
      var cta = $('#cap-cta');
      if (cta) {
        cta.addEventListener('click', function () {
          var select = $('#f-interest');
          var map = {
            'ai-solutions': 'AI solutions & strategy',
            'ai-in-software': 'AI inside our software',
            'fine-tuning': 'Model fine-tuning',
            'rag': 'RAG / knowledge assistant',
            'chatbots': 'Chatbot / WhatsApp assistant',
            'web-engineering': 'Website or product build'
          };
          var wanted = map[currentCapability];
          if (select && wanted) {
            for (var i = 0; i < select.options.length; i++) {
              if (select.options[i].text === wanted) { select.selectedIndex = i; break; }
            }
          }
          closeCapability();
          goToRoom(sections.length - 1);
        });
      }
    }

    if (stackModal) {
      $('#st-close').addEventListener('click', closeStack);
      stackModal.addEventListener('click', function (e) {
        if (e.target === stackModal) closeStack();
      });
      stackModal.addEventListener('close', function () {
        document.body.classList.remove('modal-open');
        $$('.stack').forEach(function (el) { el.classList.remove('is-active'); });
        if (stage() && stage().focusStack) stage().focusStack(null);
      });
    }

    /* 3D stage → interface */
    window.addEventListener('eneru:capability', function (e) {
      if (e.detail) openCapability(e.detail);
    });
    window.addEventListener('eneru:stack', function (e) {
      if (e.detail) openStack(e.detail);
    });
    window.addEventListener('eneru:sector', function (e) {
      $$('[data-sector]').forEach(function (el) {
        el.classList.toggle('is-active', el.getAttribute('data-sector') === e.detail);
      });
    });
  }

  function initSectorHover() {
    $$('[data-sector]').forEach(function (btn) {
      btn.addEventListener('mouseenter', function () {
        if (stage() && stage().focusSector) stage().focusSector(btn.getAttribute('data-sector'));
      });
      btn.addEventListener('mouseleave', function () {
        if (!btn.classList.contains('is-active') && stage() && stage().focusSector) {
          stage().focusSector(null);
        }
      });
    });
  }

  /* Deep links: ?room=3 opens that chapter without a smooth-scroll crawl. */
  function initDeepLink() {
    if (!window.URLSearchParams) return;
    var params = new URLSearchParams(window.location.search);
    var room = params.get('room');
    if (room === null) return;
    var idx = Math.max(0, Math.min(sections.length - 1, parseInt(room, 10) || 0));
    var el = sections[idx];
    if (!el) return;
    var prev = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    var top = roomTop(idx);
    if (top !== null) window.scrollTo(0, top);
    setRoom(idx);
    if (stage() && stage().jumpToRoom) stage().jumpToRoom(idx, true);
    window.addEventListener('eneru:stage-ready', function () {
      if (stage() && stage().jumpToRoom) stage().jumpToRoom(idx, true);
    });
    window.setTimeout(function () {
      document.documentElement.style.scrollBehavior = prev;
    }, 160);
  }

  function initStageSync() {
    window.addEventListener('eneru:stage-ready', function () {
      if (currentRoom >= 0 && stage() && stage().setRoom) stage().setRoom(currentRoom);
      if (stage() && stage().setModel) stage().setModel(estimateIndex);
      else if (stage() && stage().setFit) stage().setFit(estimateIndex / 2);
    });
  }

  function initFooterYear() {
    var y = $('#year');
    if (y) y.textContent = String(new Date().getFullYear());
  }

  function boot() {
    buildCapabilities();
    buildSectors();
    buildStacks();
    buildProcess();
    buildContact();
    initEstimate();
    initRooms();
    initKeys();
    initAnchors();
    initMenu();
    initTour();
    initForm();
    initEvents();
    initSectorHover();
    initStageSync();
    initDeepLink();
    initFooterYear();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
