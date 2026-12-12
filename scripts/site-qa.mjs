/**
 * Visual + runtime QA for the Eneru website.
 *
 *   node scripts/site-qa.mjs            (server running on port 3100)
 *
 * Launches the installed Chrome, loads every chapter at desktop / tablet /
 * mobile sizes, captures screenshots into docs/screenshots, and reports
 * console errors, WebGL status, layout overflow and DOM counts.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import config from '../server/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:3100';
const OUT = path.join(root, 'docs', 'screenshots');
const CHROME = process.env.CHROME_BIN || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

fs.mkdirSync(OUT, { recursive: true });

const errors = [];
const report = { base: BASE, screens: [], checks: [], errors };

function log(message) {
  console.log(message);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--hide-scrollbars',
    '--disable-dev-shm-usage'
  ]
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const location = message.location();
    errors.push(`console: ${message.text() || 'resource load failed'}${location?.url ? ` @ ${location.url}` : ''}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    errors.push(`requestfailed: ${request.url()} (${request.failure()?.errorText})`);
  });

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2600);

  const facts = await page.evaluate(() => {
    const canvas = document.getElementById('stage');
    const gl = canvas && (canvas.getContext('webgl2') || canvas.getContext('webgl'));
    return {
      noWebgl: document.body.classList.contains('no-webgl'),
      stageApi: typeof window.EneruStage === 'object' && window.EneruStage !== null,
      stageApiMethods: window.EneruStage ? Object.keys(window.EneruStage).sort() : [],
      canvasWidth: canvas ? canvas.width : 0,
      canvasHeight: canvas ? canvas.height : 0,
      webgl: Boolean(gl),
      sections: document.querySelectorAll('.chapter').length,
      capabilityChips: document.querySelectorAll('.chip').length,
      stackItems: document.querySelectorAll('.stack').length,
      sectors: document.querySelectorAll('.sector-row').length,
      steps: document.querySelectorAll('#process-steps li').length,
      outcomes: document.querySelectorAll('#outcomes li').length,
      heroActions: document.querySelectorAll('#arrival .actions .btn, #arrival .actions button').length,
      primaryCta: (() => {
        const el = document.getElementById('primary-cta');
        return el ? { href: el.getAttribute('href'), label: el.textContent.trim() } : null;
      })(),
      whatsappFallbackHidden: document.getElementById('whatsapp-link')?.hidden ?? null,
      proofCards: document.querySelectorAll('#proof-grid .proof-card').length,
      deliverables: document.querySelectorAll('#proof-deliverables li').length,
      engagementSteps: document.querySelectorAll('#engagement-steps li').length,
      faqItems: document.querySelectorAll('#faq-list .faq__item').length,
      bands: document.querySelectorAll('.band').length,
      navLabels: Array.from(document.querySelectorAll('.topnav a')).map((a) => a.textContent.trim()),
      consentHref: document.querySelector('.form-consent a')?.getAttribute('href'),
      footerPrivacyHref: Array.from(document.querySelectorAll('.footer-bottom a'))
        .find((a) => /privacy/i.test(a.textContent))
        ?.getAttribute('href'),
      stairTitle: document.getElementById('arrival-title')?.textContent?.trim(),
      fontsReady: document.fonts ? document.fonts.status : 'unknown',
      montserrat: document.fonts ? document.fonts.check('300 16px Montserrat') : false,
      cormorant: document.fonts ? document.fonts.check('italic 300 16px "Cormorant Garamond"') : false,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      loginHref: document.querySelector('.topbar-login')?.getAttribute('href'),
      loginBox: (() => {
        const el = document.querySelector('.topbar-login');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), right: Math.round(r.right), width: Math.round(r.width), top: Math.round(r.top) };
      })()
    };
  });
  report.facts = facts;
  log('Page facts:', JSON.stringify(facts, null, 2));

  report.checks.push(['stage API present', facts.stageApi]);
  const requiredStageApi = ['setRoom', 'jumpToRoom', 'setFit', 'setModel', 'focusCapability', 'focusStack', 'focusSector'];
  report.checks.push(['stage API exposes every method', facts.stageApi && requiredStageApi.every((m) => facts.stageApiMethods.includes(m))]);
  report.checks.push(['WebGL context created', facts.webgl]);
  report.checks.push(['no-webgl fallback not triggered', !facts.noWebgl]);
  report.checks.push(['seven chapters', facts.sections === 7]);
  report.checks.push(['six capability chips', facts.capabilityChips === 6]);
  report.checks.push(['eight stack items', facts.stackItems === 8]);
  report.checks.push(['six sector rows', facts.sectors === 6]);
  report.checks.push(['six process steps', facts.steps === 6]);
  report.checks.push(['Montserrat loaded', Boolean(facts.montserrat)]);
  report.checks.push(['Cormorant loaded', Boolean(facts.cormorant)]);
  report.checks.push(['no horizontal overflow (desktop)', facts.overflowX <= 2]);
  report.checks.push(['login points to /login', facts.loginHref === '/login']);
  report.checks.push(['login sits in the top-right corner', facts.loginBox ? facts.loginBox.right > 1300 && facts.loginBox.top < 90 : false]);
  report.checks.push(['three outcome lines in the hero', facts.outcomes === 3, `${facts.outcomes}`]);
  report.checks.push(['hero has two CTAs (no third action)', facts.heroActions === 2, `${facts.heroActions} actions`]);
  report.checks.push([
    'primary CTA falls back safely while WhatsApp is unset',
    Boolean(facts.primaryCta) && facts.primaryCta.href === '#contact' && /Start a conversation/.test(facts.primaryCta.label),
    facts.primaryCta?.href
  ]);
  report.checks.push(['WhatsApp fallback hidden while unset', facts.whatsappFallbackHidden === true]);
  report.checks.push(['task-first navigation labels', facts.navLabels.includes('What we build') && facts.navLabels.includes('Proof') && !facts.navLabels.includes('Stack')]);
  report.checks.push(['proof band: three evidence cards', facts.proofCards === 3]);
  report.checks.push(['proof band: five deliverables', facts.deliverables === 5]);
  report.checks.push(['engagement band: three steps', facts.engagementSteps === 3]);
  report.checks.push(['FAQ lists six questions', facts.faqItems === 6]);
  report.checks.push(['two editorial bands present', facts.bands === 2]);
  report.checks.push(['enquiry consent links to the privacy policy', facts.consentHref === '/privacy']);
  report.checks.push(['footer links to the privacy policy', facts.footerPrivacyHref === '/privacy']);

  const chapters = ['arrival', 'model', 'capabilities', 'sectors', 'stack', 'process', 'contact'];
  for (let i = 0; i < chapters.length; i += 1) {
    await page.goto(`${BASE}/?room=${i}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(i === 0 ? 2000 : 1300);
    const name = `site-${String(i + 1).padStart(2, '0')}-${chapters[i]}.png`;
    await page.screenshot({ path: path.join(OUT, name) });
    report.screens.push(name);
    log(`captured ${name}`);

    // Verify the chapter actually filled the viewport and its heading is visible.
    const visible = await page.evaluate(() => {
      const chapter = document.querySelector('.chapter.is-active') || document.querySelector(`[data-room="${new URLSearchParams(location.search).get('room')}"]`);
      if (!chapter) return null;
      const heading = chapter.querySelector('h1, h2');
      if (!heading) return null;
      const r = heading.getBoundingClientRect();
      return { text: heading.textContent.trim().slice(0, 60), top: r.top, left: r.left, width: r.width, height: r.height, visible: r.top < window.innerHeight && r.bottom > 0 };
    });
    report.checks.push([`chapter ${i + 1} heading visible`, Boolean(visible && visible.visible && visible.top >= 68 && visible.left >= 0 && visible.left < 860)]);
    if (!visible) log(`  ! chapter ${i + 1} heading not found`);
  }

  // Editorial bands (not chapters): proof, commercial model, FAQ
  await page.goto(`${BASE}/#proof`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = 'auto';
    document.getElementById('proof')?.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(500);
  const proofHeadingVisible = await page.evaluate(() => {
    const el = document.getElementById('proof-title');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.top < window.innerHeight;
  });
  report.checks.push(['proof band heading visible', proofHeadingVisible]);
  await page.locator('#proof').screenshot({ path: path.join(OUT, 'site-proof.png') });
  report.screens.push('site-proof.png');
  log('captured site-proof.png');

  await page.locator('#engagement').screenshot({ path: path.join(OUT, 'site-engagement.png') });
  report.screens.push('site-engagement.png');

  await page.locator('#faq').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.locator('#faq-list .faq__item summary').first().click();
  await page.waitForTimeout(350);
  const faqState = await page.evaluate(() => {
    const first = document.querySelector('#faq-list .faq__item');
    return { open: Boolean(first && first.open), answer: first?.querySelector('p')?.textContent?.trim().length || 0 };
  });
  report.checks.push(['FAQ item opens with an answer', faqState.open && faqState.answer > 20, `${faqState.answer} chars`]);
  await page.locator('#faq').screenshot({ path: path.join(OUT, 'site-faq.png') });
  report.screens.push('site-faq.png');

  // Privacy policy: stable URL, canonical metadata and complete content
  const privacyResponse = await page.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const privacy = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelector('h1')?.textContent?.trim() || '',
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
    sections: document.querySelectorAll('main section').length,
    hasEffective: /Effective\s+\d{1,2}\s+\w+\s+\d{4}/i.test(document.body.innerText),
    hasContact: document.body.innerText.includes('bhagyashree@eneruopc.in'),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth
  }));
  report.checks.push(['privacy page reachable at /privacy', privacyResponse.status() === 200, `HTTP ${privacyResponse.status()}`]);
  report.checks.push([
    'privacy page heading and canonical URL',
    /Privacy/i.test(privacy.h1) && privacy.canonical === 'https://www.eneruopc.in/privacy',
    privacy.h1
  ]);
  report.checks.push([
    'privacy content complete (sections, effective date, contact)',
    privacy.sections >= 10 && privacy.hasEffective && privacy.hasContact,
    `${privacy.sections} sections`
  ]);
  report.checks.push(['privacy page has no horizontal overflow', privacy.overflowX <= 2]);
  await page.screenshot({ path: path.join(OUT, 'site-privacy.png') });
  report.screens.push('site-privacy.png');

  // Public enquiry → CRM lead, end to end, then clean up through the API.
  const stamp = String(Date.now()).slice(-7);
  const enquiryName = `QA Site Enquiry ${stamp}`;
  await page.goto(`${BASE}/?room=6`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  await page.fill('#f-name', enquiryName);
  await page.fill('#f-company', 'QA Site Co');
  await page.fill('#f-email', `qa-site-${stamp}@example.in`);
  await page.fill('#f-phone', '9876500200');
  await page.selectOption('#f-interest', { label: 'RAG / knowledge assistant' });
  await page.selectOption('#f-data', { label: 'Documents, PDFs, manuals' });
  await page.fill('#f-message', 'Automated site QA enquiry — please ignore.');
  await page.waitForTimeout(1600); // clear the elapsed_ms bot gate
  const [enquiryResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().includes('/api/public/enquiry') && response.request().method() === 'POST'),
    page.click('#enquiry-submit')
  ]);
  report.checks.push(['enquiry form posts to the public API', enquiryResponse.status() === 201, `HTTP ${enquiryResponse.status()}`]);
  await page.waitForTimeout(700);
  const successState = await page.evaluate(() => {
    const panel = document.getElementById('form-success');
    return Boolean(panel) && panel.hidden === false && getComputedStyle(panel).display !== 'none';
  });
  report.checks.push(['enquiry shows a success panel', successState]);
  await page.screenshot({ path: path.join(OUT, 'site-enquiry-success.png') });
  report.screens.push('site-enquiry-success.png');

  const cleanup = await page.evaluate(async ({ name, adminEmail, adminPassword }) => {
    const readCsrf = () => {
      const match = document.cookie.match(/(?:^|;\s*)vc_csrf=([^;]+)/);
      return match ? decodeURIComponent(match[1]) : '';
    };
    const login = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': readCsrf() },
      body: JSON.stringify({ email: adminEmail, password: adminPassword })
    });
    const loginStatus = login.status;
    await login.text();
    if (!loginStatus.toString().startsWith('2')) return { login: loginStatus, found: false, deleted: false };
    // Login rotates the CSRF cookie by design — read the new token before writes.
    const csrf = readCsrf();
    const list = await (await fetch('/api/clients?status=lead')).json();
    const lead = (list.clients || []).find((item) => item.name === name);
    let deleted = false;
    if (lead) {
      const del = await fetch(`/api/clients/${lead.id}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf } });
      deleted = del.ok;
      await del.text();
    }
    const logout = await fetch('/api/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf } });
    await logout.text();
    return { login: loginStatus, found: Boolean(lead), deleted };
  }, { name: enquiryName, adminEmail: config.admin.email, adminPassword: config.admin.password });
  report.checks.push(['website enquiry appeared in the CRM as a lead', cleanup.login === 200 && cleanup.found === true, JSON.stringify(cleanup)]);
  report.checks.push(['QA lead removed after the test', cleanup.deleted === true]);

  // Dialogs
  await page.goto(`${BASE}/?room=2`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);
  await page.locator('.chip').first().click();
  await page.waitForTimeout(700);
  const dialogOpen = await page.evaluate(() => Boolean(document.querySelector('#capability-modal[open]')));
  report.checks.push(['capability dialog opens', dialogOpen]);
  await page.screenshot({ path: path.join(OUT, 'site-dialog-capability.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // The three-estimate example in room 1
  await page.goto(`${BASE}/?room=1`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const estimateFacts = await page.evaluate(() => ({
    tabs: document.querySelectorAll('[data-estimate]').length,
    chart: Boolean(document.querySelector('#estimate-chart svg')),
    bars: document.querySelectorAll('.chart-bar').length,
    modelLine: Boolean(document.querySelector('.chart-model-line')),
    name: document.querySelector('#estimate-name')?.textContent?.trim()
  }));
  report.checks.push(['three estimates to choose from', estimateFacts.tabs === 3]);
  report.checks.push(['the worked-example chart renders twelve past builds', estimateFacts.chart && estimateFacts.bars === 12, `${estimateFacts.bars} bars`]);
  report.checks.push(['the selected model is drawn on the chart', estimateFacts.modelLine]);

  const estimateLabels = ['average', 'line-item', 'memorised'];
  for (let i = 0; i < estimateLabels.length; i += 1) {
    await page.click(`[data-estimate="${i}"]`);
    await page.waitForTimeout(750);
    const selected = await page.evaluate(() => ({
      name: document.querySelector('#estimate-name')?.textContent?.trim(),
      line: document.querySelector('#estimate-line')?.textContent?.trim(),
      svg: Boolean(document.querySelector('#estimate-chart svg')),
      active: document.querySelectorAll('.estimate__tab.is-active').length
    }));
    report.checks.push([`estimate "${estimateLabels[i]}" updates the verdict`, Boolean(selected.name && selected.line && selected.svg && selected.active === 1), selected.name]);
    const file = `site-model-${estimateLabels[i]}.png`;
    await page.screenshot({ path: path.join(OUT, file) });
    report.screens.push(file);
  }

  // Regression: the Process room used to throw and freeze the 3D after ~6s
  await page.goto(`${BASE}/?room=5`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(8500);
  await page.mouse.wheel(0, -900);
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  await page.waitForTimeout(1500);
  report.checks.push(['the 3D survives the Process room and scrolling back up', !errors.some((e) => /getPointAt|reading 'x'|pageerror/i.test(e))]);
  const afterUp = await page.evaluate(() => document.body.getAttribute('data-room'));
  report.checks.push(['scrolling back up returns to the first chapter', afterUp === '0', `room ${afterUp}`]);

  // No duplicate DOM ids (the dialogs reuse field names carefully)
  const duplicateIds = await page.evaluate(() => {
    const seen = new Set();
    const duplicates = new Set();
    document.querySelectorAll('[id]').forEach((el) => {
      if (seen.has(el.id)) duplicates.add(el.id);
      seen.add(el.id);
    });
    return [...duplicates];
  });
  report.checks.push(['no duplicate element ids', duplicateIds.length === 0, duplicateIds.join(', ')]);

  // Presentation tour: auto-advances a chapter, then stops on user input
  await page.goto(`${BASE}/?room=0`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const roomBefore = await page.evaluate(() => document.body.getAttribute('data-room'));
  await page.click('#tour-play');
  await page.waitForTimeout(12500);
  const roomAfter = await page.evaluate(() => document.body.getAttribute('data-room'));
  report.checks.push(['the tour advances chapters by itself', roomBefore === '0' && roomAfter === '1', `${roomBefore} → ${roomAfter}`]);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // Login hand-off
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.locator('.topbar-login').click();
  await page.waitForLoadState('networkidle');
  const loginUrl = page.url();
  report.checks.push(['login button opens the CRM login', loginUrl.endsWith('/login')]);
  await page.screenshot({ path: path.join(OUT, 'site-login.png') });
  report.screens.push('site-login.png');
  log(`captured site-login.png (${loginUrl})`);

  // Tablet + mobile
  for (const [label, viewport] of [['tablet', { width: 834, height: 1112 }], ['mobile', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: label === 'mobile', hasTouch: label === 'mobile' });
    const p = await ctx.newPage();
    p.on('pageerror', (error) => errors.push(`${label} pageerror: ${error.message}`));
    await p.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(2200);
    const mobileFacts = await p.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      loginVisible: (() => {
        const el = document.querySelector('.topbar-login');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.top < 90 && r.right <= window.innerWidth + 1;
      })(),
      menuToggleVisible: (() => {
        const el = document.querySelector('.menu-toggle');
        if (!el) return false;
        return getComputedStyle(el).display !== 'none';
      })(),
      heroFontSize: getComputedStyle(document.querySelector('.display--hero')).fontSize,
      chapters: document.querySelectorAll('.chapter').length
    }));
    report[`${label}Facts`] = mobileFacts;
    report.checks.push([`${label}: no horizontal overflow`, mobileFacts.overflowX <= 2]);
    report.checks.push([`${label}: login remains in the top-right`, mobileFacts.loginVisible]);
    await p.screenshot({ path: path.join(OUT, `site-${label}-arrival.png`) });
    report.screens.push(`site-${label}-arrival.png`);
    if (label === 'mobile') {
      await p.click('#menu-toggle');
      await p.waitForTimeout(500);
      const menuState = await p.evaluate(() => {
        const menu = document.getElementById('mobile-menu');
        return { expanded: document.getElementById('menu-toggle').getAttribute('aria-expanded'), hidden: menu.hidden, visible: menu.getBoundingClientRect().height > 200 };
      });
      report.checks.push(['mobile menu opens', menuState.expanded === 'true' && !menuState.hidden && menuState.visible]);
      await p.screenshot({ path: path.join(OUT, 'site-mobile-menu.png') });
      report.screens.push('site-mobile-menu.png');
      await p.click('#menu-toggle');
      await p.waitForTimeout(400);
    }
    await p.goto(`${BASE}/?room=1`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(OUT, `site-${label}-model.png`) });
    report.screens.push(`site-${label}-model.png`);
    await p.goto(`${BASE}/?room=2`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(OUT, `site-${label}-capabilities.png`) });
    report.screens.push(`site-${label}-capabilities.png`);
    await p.goto(`${BASE}/?room=6`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(OUT, `site-${label}-contact.png`) });
    report.screens.push(`site-${label}-contact.png`);
    await p.goto(`${BASE}/#proof`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(900);
    await p.locator('#proof').screenshot({ path: path.join(OUT, `site-${label}-proof.png`) });
    report.screens.push(`site-${label}-proof.png`);
    await p.goto(`${BASE}/?room=6`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(1200);
    await p.locator('#faq').screenshot({ path: path.join(OUT, `site-${label}-faq.png`) });
    report.screens.push(`site-${label}-faq.png`);
    await p.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' });
    await p.waitForTimeout(700);
    await p.screenshot({ path: path.join(OUT, `site-${label}-privacy.png`) });
    report.screens.push(`site-${label}-privacy.png`);
    log(`captured ${label} screens`);
    await ctx.close();
  }

  report.checks.push(['no console/page errors', errors.length === 0]);
} finally {
  await browser.close();
}

const failed = report.checks.filter(([, ok]) => !ok);
fs.writeFileSync(path.join(OUT, 'site-report.json'), JSON.stringify(report, null, 2), 'utf8');

log('');
for (const [name, ok] of report.checks) log(`${ok ? '  ✓' : '  ✗'} ${name}`);
if (errors.length) {
  log('');
  log('Errors:');
  for (const error of errors) log('  -', error);
}
log('');
log(failed.length === 0 ? 'SITE QA PASS' : `SITE QA FAIL — ${failed.length} check(s)`);
process.exitCode = failed.length === 0 ? 0 : 1;
