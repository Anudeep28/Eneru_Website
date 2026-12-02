/**
 * UI smoke test through Chrome DevTools Protocol.
 * Requires Chrome running with --remote-debugging-port=9222.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import config from '../server/config.js';

const BASE = `http://127.0.0.1:${config.port}`;
const DEBUG = 'http://127.0.0.1:9222';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const targets = await fetch(`${DEBUG}/json/list`).then((response) => response.json());
const target = targets.find((item) => item.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 0;
const pending = new Map();
const pageErrors = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const entry = pending.get(message.id);
    pending.delete(message.id);
    message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    pageErrors.push(message.params?.exceptionDetails?.exception?.description || 'page error');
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

const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result?.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Page evaluation failed'
    );
  }
  return result?.result?.value;
};

async function waitFor(expression, label, timeout = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(expression)) return true;
    await sleep(150);
  }
  throw new Error(`Timed out: ${label}`);
}

async function waitForText(text, timeout = 15_000) {
  return waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, `text "${text}"`, timeout);
}

const results = [];
try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.clearBrowserCookies');
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${BASE}/login` });
  await waitFor(`Boolean(document.querySelector('#auth-form'))`, 'login form');

  const login = await evaluate(`(async () => {
    await fetch('/api/auth/session');
    const match = document.cookie.match(/(?:^|;\\s*)vc_csrf=([^;]+)/);
    const csrf = match ? decodeURIComponent(match[1]) : '';
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ email: ${JSON.stringify(config.admin.email)}, password: ${JSON.stringify(config.admin.password)} })
    });
    return response.status;
  })()`);
  if (login !== 200) throw new Error(`Login failed (${login})`);
  results.push('login ok');

  await send('Page.navigate', { url: `${BASE}/app#/clients/new` });
  await waitFor(`Boolean(document.querySelector('.client-form-page'))`, 'client form');

  const filled = await evaluate(`(() => {
    const fire = (el, type = 'input') => el.dispatchEvent(new Event(type, { bubbles: true }));
    const set = (selector, value, type = 'input') => {
      const el = document.querySelector(selector);
      if (!el) throw new Error('Missing ' + selector);
      el.value = value;
      fire(el, type);
    };
    set('#client-name', 'UI Test Client');
    set('#client-business', 'UI Test Studio');
    set('#client-mobile', '9876500011');
    set('#client-email', 'ui.test@example.com');
    set('#client-meeting', '2030-01-15T15:30');
    const select = document.querySelector('[data-service-select]');
    const option = [...select.options].find((item) => item.textContent.startsWith('Instagram'));
    select.value = option.value;
    fire(select, 'change');
    set('[data-field="vendor_name"]', 'UI Vendor Co');
    set('[data-field="outsourced_amount"]', '4500');
    set('[data-field="my_amount"]', '6500');
    set('[data-field="notes"]', 'Automated UI check');
    document.querySelector('[data-add-software]').click();
    const softwareRow = document.querySelector('[data-sw-field="software_name"]');
    softwareRow.value = 'Canva Pro';
    fire(softwareRow);
    const swAmount = document.querySelector('[data-sw-field="subscription_amount"]');
    swAmount.value = '999';
    fire(swAmount);
    return {
      total: document.querySelector('[data-service-total]').textContent,
      summary: document.querySelector('#summary-total').textContent,
      softwareRows: document.querySelectorAll('[data-sw-row]').length
    };
  })()`);
  if (!filled.total.includes('11,000')) throw new Error(`Unexpected service total: ${filled.total}`);
  if (filled.softwareRows !== 1) throw new Error('Software row was not added');
  results.push(`form totals ok (${filled.summary})`);

  await evaluate(`document.querySelector('#save-client').click()`);
  await waitFor(`location.hash.startsWith('#/clients/') && Boolean(document.querySelector('.client-detail-page'))`, 'client detail after save', 20_000);
  await waitForText('UI Test Client');
  await sleep(2000);
  const detail = await evaluate(`(() => ({
    hash: location.hash,
    title: document.querySelector('.client-hero h2')?.textContent,
    total: document.querySelector('.quote-amount')?.textContent.trim(),
    messages: [...document.querySelectorAll('.message-row')].map((row) => row.innerText.replace(/\\s+/g, ' ').trim()),
    notifications: document.querySelectorAll('.message-row').length
  }))()`);
  if (!detail.total?.includes('11,000')) throw new Error(`Quote total wrong: ${detail.total}`);
  if (detail.notifications < 2) throw new Error(`Expected welcome notifications, saw ${detail.notifications}`);
  results.push(`client created (${detail.total}), ${detail.notifications} welcome messages`);

  const complete = await evaluate(`(() => {
    const button = document.querySelector('[data-action="complete-service"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!complete) throw new Error('Complete-service button missing');
  await waitFor(`Boolean(document.querySelector('.modal [data-confirm]'))`, 'confirm dialog');
  await evaluate(`document.querySelector('.modal [data-confirm]').click()`);
  await waitFor(`Boolean(document.querySelector('.work-card.status-completed'))`, 'completed work card', 20_000);
  await sleep(2200);
  const completed = await evaluate(`(() => ({
    completedCards: document.querySelectorAll('.work-card.status-completed').length,
    completionMessages: [...document.querySelectorAll('.message-row')].map((row) => row.innerText.replace(/\\s+/g, ' ')).filter((text) => text.includes('complete')).length
  }))()`);
  if (completed.completedCards < 1) throw new Error('Work was not marked complete');
  results.push(`service completion ok (${completed.completionMessages} completion messages)`);

  const screenshot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  await fs.mkdir(path.resolve(config.root, 'docs/screenshots'), { recursive: true });
  await fs.writeFile(
    path.resolve(config.root, 'docs/screenshots/desktop-ui-created-client.png'),
    Buffer.from(screenshot.data, 'base64')
  );

  const cleanup = await evaluate(`(async () => {
    const id = location.hash.split('/').pop();
    const csrf = (document.cookie.match(/(?:^|;\\s*)vc_csrf=([^;]+)/) || [])[1] || '';
    const response = await fetch('/api/clients/' + id, { method: 'DELETE', headers: { 'X-CSRF-Token': decodeURIComponent(csrf) } });
    return response.status;
  })()`);
  if (cleanup !== 200) throw new Error(`Cleanup failed (${cleanup})`);
  results.push('cleanup ok');

  if (pageErrors.length) throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
  console.log('UI SMOKE PASS');
  for (const line of results) console.log(' ✓', line);
} catch (error) {
  console.error('UI SMOKE FAIL:', error.message);
  for (const line of results) console.log(' ✓', line);
  process.exitCode = 1;
} finally {
  socket.close();
}
