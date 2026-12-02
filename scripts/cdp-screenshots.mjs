/**
 * Screenshot QA through the Chrome DevTools Protocol.
 *
 * Start headless Chrome first (the npm `screenshots` script does this via
 * scripts/screenshots.mjs when Playwright can launch; on sandboxed machines run
 * Chrome manually with --remote-debugging-port=9222).
 *
 * This driver:
 *  1. logs in through the real API inside the browser
 *  2. visits every route at desktop / tablet / phone widths
 *  3. captures full-page screenshots and checks horizontal overflow
 *  4. captures the client quotation page
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../server/config.js';

const BASE = `http://127.0.0.1:${config.port}`;
const DEBUG = process.env.CHROME_DEBUG_URL || 'http://127.0.0.1:9222';
const OUT = path.resolve(config.root, 'docs/screenshots');

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 960, mobile: false },
  { name: 'tablet', width: 834, height: 1112, mobile: true },
  { name: 'mobile', width: 390, height: 844, mobile: true }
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getPageTarget() {
  const list = await fetch(`${DEBUG}/json/list`).then((response) => response.json());
  const page = list.find((target) => target.type === 'page');
  if (!page) throw new Error('No Chrome page target found.');
  return page;
}

async function connect() {
  const target = await getPageTarget();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];

  socket.addEventListener('message', (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${message.error.message} (${message.error.code})`));
      else entry.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params?.exceptionDetails;
      pageErrors.push(details?.exception?.description || details?.text || 'Unknown page error');
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
      consoleErrors.push(
        (message.params.args || [])
          .map((arg) => arg.value ?? arg.description ?? '')
          .filter(Boolean)
          .join(' ')
      );
    }
  });

  const send = (method, params = {}, timeout = 30_000) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        }
      });
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  return { socket, send, consoleErrors, pageErrors };
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const { socket, send, consoleErrors, pageErrors } = await connect();
  const problems = [];
  try {
    await send('Network.clearBrowserCookies');
    await send('Page.navigate', { url: `${BASE}/login` });
    await waitForSelector(send, '#auth-form');
    await sleep(700);
    await capture(send, 'login', 'desktop');

    const email = config.admin.email || 'anudeep@eneruopc.in';
    const password = config.admin.password || '';
    const login = await send('Runtime.evaluate', {
      expression: `(async () => {
        await fetch('/api/auth/session');
        const match = document.cookie.match(/(?:^|;\\s*)vc_csrf=([^;]+)/);
        const csrf = match ? decodeURIComponent(match[1]) : '';
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
          body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)} })
        });
        return { status: response.status, body: await response.json() };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    const loginResult = login?.result?.value;
    if (loginResult?.status !== 200) throw new Error(`Login failed: ${JSON.stringify(loginResult)}`);

    await send('Page.navigate', { url: `${BASE}/app#/dashboard` });
    await waitForSelector(send, '.dashboard-page');

    const clientData = await evaluate(
      send,
      `fetch('/api/clients?status=active').then(r => r.json()).then(d => d.clients[0]?.id || null)`
    );
    if (!clientData) throw new Error('No active client for detail screenshots.');
    ROUTES.find((route) => route.name === 'client-detail').hash = `#/clients/${clientData}`;

    const quotePath = await evaluate(
      send,
      `fetch('/api/clients/${clientData}').then(r => r.json()).then(d => new URL(d.client.quote_url).pathname)`
    );

    const captured = [];
    for (const viewport of VIEWPORTS) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: viewport.mobile
      });
      for (const route of ROUTES) {
        await send('Page.navigate', { url: `${BASE}/app${route.hash}` });
        try {
          await waitForSelector(send, route.selector);
        } catch {
          problems.push(`${viewport.name}/${route.name}: ${route.selector} missing`);
          continue;
        }
        await sleep(550);
        const overflow = await evaluate(
          send,
          'document.documentElement.scrollWidth - document.documentElement.clientWidth'
        );
        if (overflow > 2) problems.push(`${viewport.name}/${route.name}: horizontal overflow ${overflow}px`);

        // Make the viewport tall enough to avoid fixed-header artifacts in
        // full-page captures, then screenshot the whole document.
        const contentHeight = await evaluate(
          send,
          'Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)'
        );
        const captureHeight = Math.min(Math.max(contentHeight, viewport.height), 14000);
        await send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: captureHeight,
          deviceScaleFactor: 1,
          mobile: viewport.mobile
        });
        await sleep(300);
        const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
        await fs.writeFile(
          path.join(OUT, `${viewport.name}-${route.name}.png`),
          Buffer.from(shot.data, 'base64')
        );
        await send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: viewport.mobile
        });
        captured.push(`${viewport.name}/${route.name}`);
      }

      if (quotePath) {
        await send('Page.navigate', { url: `${BASE}${quotePath}` });
        await waitForSelector(send, 'body');
        await sleep(500);
        const contentHeight = await evaluate(
          send,
          'Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)'
        );
        await send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: Math.min(Math.max(contentHeight, viewport.height), 14000),
          deviceScaleFactor: 1,
          mobile: viewport.mobile
        });
        await sleep(250);
        const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
        await fs.writeFile(
          path.join(OUT, `${viewport.name}-quotation.png`),
          Buffer.from(shot.data, 'base64')
        );
        captured.push(`${viewport.name}/quotation`);
        await send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: viewport.mobile
        });
      }
    }

    for (const message of [...new Set(consoleErrors)]) problems.push(`console: ${message}`);
    for (const message of [...new Set(pageErrors)]) problems.push(`pageerror: ${message}`);

    const report = { base: BASE, captured, problems };
    await fs.writeFile(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`Captured ${captured.length} screenshots in docs/screenshots`);
    if (problems.length) {
      console.log('\nProblems:');
      for (const problem of problems) console.log(` - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log('No console errors or horizontal overflow detected.');
    }
  } finally {
    socket.close();
  }
}

async function waitForSelector(send, selector, timeout = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const found = await evaluate(
      send,
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`
    );
    if (found) return true;
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${selector}`);
}

async function evaluate(send, expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  return result?.result?.value;
}

async function capture(send, name, viewportName) {
  const contentHeight = await evaluate(
    send,
    'Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)'
  );
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: Math.max(contentHeight, 960),
    deviceScaleFactor: 1,
    mobile: false
  });
  await sleep(250);
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.writeFile(path.join(OUT, `${viewportName}-${name}.png`), Buffer.from(shot.data, 'base64'));
}

main().catch((error) => {
  console.error('Screenshot QA failed:', error.message);
  process.exitCode = 1;
});

