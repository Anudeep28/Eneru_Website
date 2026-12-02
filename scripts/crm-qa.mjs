/**
 * Visual + runtime QA for the Eneru CRM (and its hand-off from the website).
 *
 *   node scripts/crm-qa.mjs            (server running on APP_PORT, default 3100)
 *
 * Signs in with the admin account from .env, captures every screen at desktop,
 * tablet and mobile into docs/screenshots, and checks for console errors,
 * layout overflow and leftover old branding.
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import config from '../server/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.QA_BASE || `http://127.0.0.1:${config.port}`;
const OUT = path.join(root, 'docs', 'screenshots');
const CHROME = process.env.CHROME_BIN || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EMAIL = process.env.QA_EMAIL || config.admin.email;
const PASSWORD = process.env.QA_PASSWORD || config.admin.password;

fs.mkdirSync(OUT, { recursive: true });

const problems = [];
const errors = [];
const screens = [];

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'tablet', width: 834, height: 1112, mobile: true },
  { name: 'mobile', width: 390, height: 844, mobile: true }
];

const ROUTES = [
  { name: 'dashboard', hash: '#/dashboard', selector: '.dashboard-page' },
  { name: 'clients', hash: '#/clients', selector: '.clients-page' },
  { name: 'new-client', hash: '#/clients/new', selector: '.client-form-page' },
  { name: 'usage', hash: '#/usage', selector: '.usage-page' },
  { name: 'notifications', hash: '#/notifications', selector: '.notifications-page' },
  { name: 'history', hash: '#/history', selector: '.clients-page' },
  { name: 'settings', hash: '#/settings', selector: '.settings-page' }
];

function check(name, ok, detail = '') {
  problems.push({ name, ok, detail });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars', '--disable-dev-shm-usage']
});

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`http ${response.status()}: ${response.url()}`);
  });

  // 1. Sign-in screen
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#auth-form');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'desktop-login.png') });
  screens.push('desktop-login.png');
  const loginBrand = await page.evaluate(() => ({
    text: document.body.innerText,
    title: document.title,
    mark: document.querySelector('.brand-mark')?.textContent?.trim(),
    siteLink: document.querySelector('.auth-site-link a')?.getAttribute('href')
  }));
  check('login screen is branded Eneru', loginBrand.text.includes('Eneru'), loginBrand.title);
  check('no old brand on the login screen', !/vrushali/i.test(loginBrand.text));
  check('login brand mark is E', loginBrand.mark === 'E', loginBrand.mark);
  check('login screen links back to the website', loginBrand.siteLink === '/');

  // 2. Sign in
  await page.fill('#auth-email', EMAIL);
  await page.fill('#auth-password', PASSWORD);
  await page.click('#auth-submit');
  await page.waitForURL(`${BASE}/app`, { timeout: 20000 });
  await page.waitForSelector('.dashboard-page', { timeout: 20000 });
  check('admin sign-in reaches the CRM dashboard', page.url().includes('/app'));

  // 3. Website stays public even while signed in; /app is the workspace
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const site = await page.evaluate(() => ({
    title: document.title,
    hasSiteHero: Boolean(document.querySelector('.display--hero')),
    hasCrmShell: Boolean(document.querySelector('.app-shell'))
  }));
  check('signed-in visitor still gets the website at /', site.hasSiteHero && !site.hasCrmShell, site.title);
  await page.goto(`${BASE}/app#/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.dashboard-page');

  // 4. Find a client for the detail screen + a quotation link
  const clientInfo = await page.evaluate(async () => {
    const response = await fetch('/api/clients?status=active');
    const data = await response.json();
    const client = (data.clients || [])[0];
    if (!client) return null;
    const detail = await (await fetch(`/api/clients/${client.id}`)).json();
    return { id: client.id, quotePath: new URL(detail.client.quote_url).pathname };
  });
  if (!clientInfo) throw new Error('No active clients — run npm run seed:demo first.');
  ROUTES.push({ name: 'client-detail', hash: `#/clients/${clientInfo.id}`, selector: '.client-detail-page' });

  // 5. Every route at every size
  let brandingHits = 0;
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of ROUTES) {
      await page.goto(`${BASE}/app${route.hash}`, { waitUntil: 'networkidle' });
      try {
        await page.waitForSelector(route.selector, { timeout: 15000 });
      } catch {
        problems.push({ name: `${viewport.name}/${route.name} renders`, ok: false, detail: `${route.selector} missing` });
        console.log(`  ✗ ${viewport.name}/${route.name} renders — ${route.selector} missing`);
        continue;
      }
      await page.waitForTimeout(450);
      const metrics = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        text: document.body.innerText,
        title: document.title
      }));
      if (metrics.overflow > 2) problems.push({ name: `${viewport.name}/${route.name} no overflow`, ok: false, detail: `${metrics.overflow}px` });
      if (/vrushali/i.test(metrics.text)) brandingHits += 1;
      if (!/Eneru/.test(metrics.title)) problems.push({ name: `${viewport.name}/${route.name} title`, ok: false, detail: metrics.title });

      const file = `${viewport.name}-${route.name}.png`;
      await page.screenshot({ path: path.join(OUT, file), fullPage: false });
      screens.push(file);
    }

    // Quotation page (public, no CRM chrome) at this size too.
    await page.goto(`${BASE}${clientInfo.quotePath}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(450);
    const quoteFile = `${viewport.name}-quotation.png`;
    await page.screenshot({ path: path.join(OUT, quoteFile), fullPage: false });
    screens.push(quoteFile);

    console.log(`  captured ${viewport.name} screens (${ROUTES.length + 1})`);
  }
  check('no leftover Vrushali branding in any CRM screen', brandingHits === 0, `${brandingHits} screens`);
  check('no horizontal overflow on any CRM screen', !problems.some((p) => p.name.endsWith('no overflow')));
  check('every CRM screen rendered', !problems.some((p) => p.name.endsWith('renders')));

  // 6. Business email is the contact address on quotations and in settings
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}/app#/settings`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.settings-page');
  const businessEmail = await page.inputValue('#b-email');
  check('business profile email is bhagyashree@eneruopc.in', businessEmail === 'bhagyashree@eneruopc.in', businessEmail);

  // 7. Quotation page content check
  await page.goto(`${BASE}${clientInfo.quotePath}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const quote = await page.evaluate(() => ({ text: document.body.innerText, title: document.title }));
  check('quotation page renders for the client', quote.text.length > 100);
  check('quotation page uses the EN- quote prefix', !/VD-\d{4}/.test(quote.text));
  check('quotation page shows the new contact email', quote.text.includes('bhagyashree@eneruopc.in'));
  check('quotation page has no old branding', !/vrushali/i.test(quote.text));

  await page.goto(`${BASE}/app#/dashboard`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.dashboard-page');
  await page.click('#logout-btn');
  await page.waitForTimeout(1200);
  check('logout returns to the sign-in screen', page.url().endsWith('/login'), page.url());

  check('no console or page errors', errors.length === 0, `${errors.length}`);
} finally {
  await browser.close();
}

const failed = problems.filter((p) => !p.ok);
const report = { base: BASE, screens, checks: problems, errors };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

if (errors.length) {
  console.log('');
  console.log('Errors:');
  for (const error of errors) console.log('  -', error);
}
console.log('');
console.log(failed.length === 0 ? `CRM QA PASS — ${screens.length} screenshots` : `CRM QA FAIL — ${failed.length} problem(s)`);
process.exitCode = failed.length === 0 ? 0 : 1;
