/**
 * Visual QA: signs in with the admin account and captures every key screen at
 * desktop, tablet and phone widths. Also checks for console errors and
 * horizontal overflow.
 *
 *   npm run screenshots
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';
import config from '../server/config.js';

const BASE = `http://127.0.0.1:${config.port}`;
const OUT = path.resolve(config.root, 'docs/screenshots');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'tablet', width: 834, height: 1112 },
  { name: 'mobile', width: 390, height: 844 }
];

const ROUTES = [
  { name: 'dashboard', hash: '#/dashboard', selector: '.dashboard-page' },
  { name: 'clients', hash: '#/clients', selector: '.clients-page' },
  { name: 'client-detail', hash: null, selector: '.client-detail-page' },
  { name: 'new-client', hash: '#/clients/new', selector: '.client-form-page' },
  { name: 'usage', hash: '#/usage', selector: '.usage-page' },
  { name: 'notifications', hash: '#/notifications', selector: '.notifications-page' },
  { name: 'history', hash: '#/history', selector: '.clients-page' },
  { name: 'settings', hash: '#/settings', selector: '.settings-page' }
];

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const executablePath = (await fs.access(CHROME).then(() => CHROME).catch(() => EDGE));
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none']
  });

  const problems = [];
  const results = [];

  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#auth-form');
  await page.fill('#auth-email', config.admin.email || 'anudeep@eneruopc.in');
  await page.fill('#auth-password', config.admin.password || '');
  await page.click('#auth-submit');
  await page.waitForURL(`${BASE}/app`, { timeout: 15_000 });
  await page.waitForSelector('.dashboard-page', { timeout: 15_000 });

  // Pick a real client for the detail screenshot.
  const clients = await page.evaluate(() => fetch('/api/clients?status=active').then((response) => response.json()));
  const sampleClient = clients.clients[0];
  if (!sampleClient) throw new Error('No active clients available for screenshots.');
  ROUTES.find((route) => route.name === 'client-detail').hash = `#/clients/${sampleClient.id}`;

  const quotePath = await page.evaluate(async (id) => {
    const data = await fetch(`/api/clients/${id}`).then((response) => response.json());
    return data.client?.quote_url ? new URL(data.client.quote_url).pathname : null;
  }, sampleClient.id);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of ROUTES) {
      await page.goto(`${BASE}/${route.hash}`, { waitUntil: 'networkidle' });
      try {
        await page.waitForSelector(route.selector, { timeout: 12_000 });
      } catch {
        problems.push(`${viewport.name}/${route.name}: selector ${route.selector} not found`);
        continue;
      }
      await page.waitForTimeout(450);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      if (overflow > 2) problems.push(`${viewport.name}/${route.name}: horizontal overflow ${overflow}px`);
      await page.screenshot({
        path: path.join(OUT, `${viewport.name}-${route.name}.png`),
        fullPage: true
      });
      results.push(`${viewport.name}/${route.name}`);
    }

    if (quotePath) {
      const quotePage = await context.newPage();
      await quotePage.setViewportSize({ width: viewport.width, height: viewport.height });
      await quotePage.goto(`${BASE}${quotePath}`, { waitUntil: 'networkidle' });
      await quotePage.waitForSelector('.quote-page, .quote-sheet, body', { timeout: 10_000 });
      await quotePage.waitForTimeout(300);
      await quotePage.screenshot({
        path: path.join(OUT, `${viewport.name}-quotation.png`),
        fullPage: true
      });
      await quotePage.close();
      results.push(`${viewport.name}/quotation`);
    }
  }

  await browser.close();
  await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify({ results, problems }, null, 2));

  console.log(`Captured ${results.length} screenshots in docs/screenshots`);
  if (problems.length) {
    console.log('\nProblems found:');
    for (const problem of [...new Set(problems)]) console.log(` - ${problem}`);
    process.exitCode = 1;
  } else {
    console.log('No console errors or horizontal overflow detected.');
  }
}

main().catch((error) => {
  console.error('Screenshot run failed:', error);
  process.exitCode = 1;
});

