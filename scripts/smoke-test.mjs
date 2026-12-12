/**
 * End-to-end API smoke test on an isolated PostgreSQL database.
 *
 *   npm test
 *
 * Creates `eneru_crm_test`, applies migrations, seeds an admin + catalogue,
 * boots the Express app on a random port and exercises the full workflow:
 * auth/CSRF, client + quotation creation, welcome & completion notifications,
 * dashboard, usage maths, public quotation page/PDF, settings and history.
 * The test database is dropped afterwards.
 */
import 'dotenv/config';
import pg from 'pg';
import crypto from 'node:crypto';

const SOURCE_URL = process.env.DATABASE_URL;
if (!SOURCE_URL) {
  console.error('DATABASE_URL is missing from .env');
  process.exit(1);
}

const TEST_DB = 'eneru_crm_test';
const adminUrl = new URL(SOURCE_URL);
adminUrl.pathname = '/postgres';
const testUrl = new URL(SOURCE_URL);
testUrl.pathname = `/${TEST_DB}`;

const results = [];
let failures = 0;

function pass(name, note = '') {
  results.push({ name, note });
  console.log(`  ✓ ${name}${note ? ` — ${note}` : ''}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function isoOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

async function waitForNotificationState(request, clientId, expectedMinimum, timeoutMs = 12_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const detail = await request(`/api/clients/${clientId}`);
    const notifications = detail.json.notifications || [];
    const settled = notifications.filter((item) => ['simulated', 'sent', 'failed'].includes(item.status));
    if (settled.length >= expectedMinimum) return notifications;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Notifications did not settle in time');
}

async function main() {
  const maintenance = new pg.Client({ connectionString: adminUrl.toString() });
  await maintenance.connect();
  await maintenance.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await maintenance.query(`CREATE DATABASE ${TEST_DB}`);
  await maintenance.end();

  process.env.DATABASE_URL = testUrl.toString();
  process.env.NODE_ENV = 'test';
  process.env.APP_URL = 'http://127.0.0.1:3000';
  process.env.EMAIL_MODE = 'console';
  process.env.WHATSAPP_MODE = 'link';
  process.env.ADMIN_EMAIL = '';
  process.env.ADMIN_PASSWORD = '';

  const { runMigrations } = await import('../server/migrate.js');
  const { query, closePool } = await import('../server/db.js');
  const { defaultCatalog, defaultSettings } = await import('../server/defaults.js');
  const { hashPassword } = await import('../server/lib/auth.js');
  const { createApp } = await import('../server/index.js');

  await runMigrations({ log: () => {} });
  for (const item of defaultCatalog) {
    await query(
      `INSERT INTO services_catalog (name, category, is_system, sort_order) VALUES ($1, $2, true, $3)`,
      [item.name, item.category, item.sort]
    );
  }
  for (const [key, value] of Object.entries(defaultSettings)) {
    // Migrations already seed some of these keys (e.g. notifications in 003/004),
    // so merge the defaults rather than assuming an empty table.
    await query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value`,
      [key, JSON.stringify(value)]
    );
  }
  const admin = await query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin') RETURNING id`,
    ['Smoke Admin', 'smoke@example.com', await hashPassword('SmokePass123')]
  );
  assert(admin.rows[0].id, 'admin seed failed');
  pass('database prepared and seeded');

  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const cookies = new Map();
  async function request(path, { method = 'GET', body, csrf = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (csrf) headers['X-CSRF-Token'] = cookies.get('vc_csrf') || '';
    if (cookies.size > 0) {
      headers.Cookie = [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
    }
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual'
    });
    const setCookie = response.headers.getSetCookie?.() || [];
    for (const cookie of setCookie) {
      const pair = cookie.split(';')[0];
      const index = pair.indexOf('=');
      if (index > 0) cookies.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* html response */
    }
    return { status: response.status, json, text, headers: response.headers };
  }

  try {
    /* ---------------- health & auth ---------------- */
    const health = await request('/api/health');
    assert(health.status === 200 && health.json.database === 'connected', 'health check failed');
    pass('health endpoint reports PostgreSQL connected');

    const privacy = await request('/privacy');
    assert(privacy.status === 200, `privacy page expected 200, got ${privacy.status}`);
    assert(/Privacy\s*<em>policy/i.test(privacy.text), 'privacy page content missing');
    assert(privacy.text.includes('https://www.eneruopc.in/privacy'), 'privacy page canonical URL missing');
    const privacyRedirect = await request('/privacy-policy');
    assert(privacyRedirect.status === 301, `privacy redirect expected 301, got ${privacyRedirect.status}`);
    pass('privacy policy served at /privacy (legacy URL redirects)');

    const session0 = await request('/api/auth/session');
    assert(session0.json.authenticated === false, 'fresh session was authenticated');
    assert(cookies.get('vc_csrf'), 'CSRF cookie not issued');
    pass('CSRF cookie issued for anonymous visitor');

    const noCsrf = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'smoke@example.com', password: 'SmokePass123' },
      csrf: false
    });
    assert(noCsrf.status === 403, `login without CSRF expected 403, got ${noCsrf.status}`);
    pass('login without CSRF token rejected');

    const wrongPassword = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'smoke@example.com', password: 'wrong-password' }
    });
    assert(wrongPassword.status === 401, `wrong password expected 401, got ${wrongPassword.status}`);
    pass('wrong password rejected');

    const login = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'smoke@example.com', password: 'SmokePass123' }
    });
    assert(login.status === 200 && login.json.user.role === 'admin', 'login failed');
    pass('admin login succeeds');

    const unauth = await fetch(`${base}/api/dashboard`);
    assert(unauth.status === 401, `unauthenticated dashboard expected 401, got ${unauth.status}`);
    pass('dashboard requires authentication');

    /* ---------------- client + quotation ---------------- */
    const invalid = await request('/api/clients', {
      method: 'POST',
      body: { name: 'A', mobile: '123', services: [] }
    });
    assert(invalid.status === 422, `invalid client expected 422, got ${invalid.status}`);
    pass('client validation rejects incomplete form');

    const createPayload = {
      name: 'Smoke Test Client',
      business_name: 'Bold <b>Studio</b>',
      mobile: '9876543210',
      email: 'client@example.com',
      next_meeting_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      send_welcome: true,
      services: [
        {
          service_name: 'Website',
          service_type: 'short-term',
          priority: 'high',
          due_date: isoOffset(2),
          vendor_name: 'Dev Studio',
          outsourced_amount: 12000,
          my_amount: 18000,
          notes: 'Six page website',
          software: [{ software_name: 'Figma', vendor_name: 'Figma', subscription_amount: 1200, billing_cycle: 'monthly' }]
        },
        {
          service_name: 'Video',
          service_type: 'one-time',
          due_date: isoOffset(5),
          outsourced_amount: 5000,
          my_amount: 5000,
          software: [{ software_name: 'Adobe Creative Cloud', subscription_amount: 24000, billing_cycle: 'yearly' }]
        }
      ]
    };
    const created = await request('/api/clients', { method: 'POST', body: createPayload });
    assert(created.status === 201, `client create expected 201, got ${created.status}: ${created.text.slice(0, 200)}`);
    const client = created.json.client;
    assert(/^EN-\d{4}-\d+$/.test(client.quote_number), `unexpected quote number ${client.quote_number}`);
    assert(created.json.services.length === 2, 'expected 2 services');
    assert(Number(created.json.totals.total) === 40_000, `expected total 40000, got ${created.json.totals.total}`);
    assert(created.json.notified === 2, `expected 2 welcome messages queued, got ${created.json.notified}`);
    pass('client created with quotation', `${client.quote_number} · INR 40,000`);

    const notifications = await waitForNotificationState(request, client.id, 2);
    const welcome = notifications.filter((item) => item.kind === 'welcome');
    assert(welcome.length === 2, `expected 2 welcome notifications, got ${welcome.length}`);
    assert(welcome.some((item) => item.channel === 'email'), 'missing welcome email');
    assert(welcome.some((item) => item.channel === 'whatsapp'), 'missing welcome WhatsApp');
    assert(welcome.every((item) => ['simulated', 'sent'].includes(item.status)), 'welcome notification failed');
    assert(welcome.some((item) => item.payload?.quote_url?.includes('/q/')), 'quote link missing from notification');
    pass('welcome + quotation delivered on email and WhatsApp');

    const detail = await request(`/api/clients/${client.id}`);
    assert(detail.json.services.length === 2, 'client detail services mismatch');
    assert(detail.json.services[0].software?.[0]?.software_name === 'Figma', 'software not persisted');
    pass('client detail returns services and software');

    /* ---------------- internal service journal ---------------- */
    // Operator-only working notes. Must round-trip, must be XSS-safe, and must
    // NEVER appear on the client quotation or PDF.
    {
      const svc = detail.json.services[0];
      assert(Array.isArray(svc.journal), 'journal array missing from client detail');
      assert(svc.journal_count === 0, 'new service should start with 0 journal entries');

      const mk = await request('/api/journal', {
        method: 'POST',
        body: { client_service_id: svc.id, body: 'called vendor about domain transfer' }
      });
      assert(mk.status === 201, `journal create expected 201, got ${mk.status}`);
      const entryId = mk.json.entry.id;
      pass('journal entry created');

      // Blank bodies must be rejected by validation.
      const blank = await request('/api/journal', {
        method: 'POST',
        body: { client_service_id: svc.id, body: '   ' }
      });
      assert(blank.status === 422, `blank journal body expected 422, got ${blank.status}`);
      pass('blank journal entry rejected');

      // XSS payload must be stored verbatim and served escaped-safe (raw JSON).
      const xss = await request('/api/journal', {
        method: 'POST',
        body: { client_service_id: svc.id, body: '<script>alert(1)</script>' }
      });
      assert(xss.status === 201, 'xss journal create failed');

      const after = await request(`/api/clients/${client.id}`);
      const svcAfter = after.json.services.find((s) => s.id === svc.id);
      assert(svcAfter.journal_count === 2, `expected 2 entries, got ${svcAfter.journal_count}`);
      assert(svcAfter.journal[0].body === '<script>alert(1)</script>', 'xss body not stored verbatim');
      pass('journal round-trips through client detail, newest first');

      // Edit.
      const patched = await request(`/api/journal/${entryId}`, {
        method: 'PATCH',
        body: { body: 'called vendor — rescheduled to Friday' }
      });
      assert(patched.status === 200, `journal patch expected 200, got ${patched.status}`);
      assert(patched.json.entry.body.includes('rescheduled'), 'journal patch did not persist');
      pass('journal entry edited');

      // INTERNAL-ONLY: the quotation page must never contain journal text.
      const quotePage2 = await request(new URL(client.quote_url).pathname);
      assert(!quotePage2.text.includes('called vendor'), 'journal LEAKED onto quotation page');
      assert(!quotePage2.text.includes('rescheduled'), 'journal edit LEAKED onto quotation page');
      pass('journal text absent from client quotation');

      // Delete.
      const del = await request(`/api/journal/${entryId}`, { method: 'DELETE' });
      assert(del.status === 200, `journal delete expected 200, got ${del.status}`);
      const finalDetail = await request(`/api/clients/${client.id}`);
      const svcFinal = finalDetail.json.services.find((s) => s.id === svc.id);
      assert(svcFinal.journal_count === 1, `expected 1 entry after delete, got ${svcFinal.journal_count}`);
      pass('journal entry deleted');
    }

    /* ---------------- public quotation ---------------- */
    const quotePath = new URL(client.quote_url).pathname;
    const quotePage = await request(quotePath);
    assert(quotePage.status === 200, `quotation page expected 200, got ${quotePage.status}`);
    assert(quotePage.text.includes('Smoke Test Client'), 'quotation missing client name');
    assert(quotePage.text.includes('&lt;b&gt;Studio&lt;/b&gt;'), 'business name was not HTML-escaped');
    assert(!quotePage.text.includes('Bold <b>Studio</b>'), 'raw HTML injected into quotation');
    assert(quotePage.text.includes('40,000'), 'quotation missing grand total');
    pass('public quotation page renders escaped totals');

    const pdf = await fetch(`${base}${quotePath}/pdf`);
    assert(pdf.status === 200, `quotation PDF expected 200, got ${pdf.status}`);
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    assert(pdfBytes.subarray(0, 4).toString() === '%PDF', 'quotation PDF has invalid header');
    assert(pdf.headers.get('content-type')?.includes('application/pdf'), 'quotation PDF content-type wrong');
    pass('quotation PDF generated', `${Math.round(pdfBytes.length / 1024)} KB`);

    const missingQuote = await request('/q/not-a-real-token');
    assert(missingQuote.status === 404, `unknown quotation token expected 404, got ${missingQuote.status}`);
    pass('unknown quotation token returns 404');

    /* ---------------- dashboard + usage ---------------- */
    const dashboard = await request('/api/dashboard');
    assert(dashboard.status === 200, 'dashboard failed');
    assert(dashboard.json.stats.active_clients === 1, 'dashboard active clients mismatch');
    assert(dashboard.json.stats.open_works === 2, 'dashboard open works mismatch');
    assert(dashboard.json.stats.vendor_pending === 17_000, `vendor pending expected 17000, got ${dashboard.json.stats.vendor_pending}`);
    assert(dashboard.json.priorities.length === 2, 'dashboard priorities mismatch');
    pass('dashboard aggregates priorities and outsourced payables');

    /* Dashboard client grouping: services nested under their client, and the
       flat priorities list must still agree with the grouped one. */
    {
      const groups = dashboard.json.client_groups;
      assert(Array.isArray(groups), 'client_groups missing from dashboard payload');
      assert(groups.length >= 1, 'expected at least one client group');

      // Every service in a group belongs to that group's client, and the group
      // count matches the service list it carries.
      let groupedServiceCount = 0;
      for (const g of groups) {
        assert(g.client_id, 'client group missing client_id');
        assert(Array.isArray(g.services) && g.services.length > 0, 'client group with no services');
        assert(g.service_count === g.services.length, 'group service_count does not match services length');
        for (const s of g.services) {
          assert(s.client_id === g.client_id, 'service attributed to the wrong client group');
          groupedServiceCount += 1;
        }
      }

      // The flat list and the grouped list are two views of the same rows.
      assert(
        groupedServiceCount === dashboard.json.priorities.length,
        `grouped services (${groupedServiceCount}) != flat priorities (${dashboard.json.priorities.length})`
      );

      // A group holding overdue or due-today work must default to open, so
      // urgent work is never collapsed out of sight.
      for (const g of groups) {
        const hasUrgent = g.services.some((s) => s.due_label && /overdue|today/i.test(s.due_label));
        if (hasUrgent) {
          assert(g.default_open === true, `group ${g.client_name} has urgent work but default_open=false`);
        }
      }
      pass('dashboard groups services under clients with due-date summaries');
    }

    /* Regression guard: days_until must never be NaN.
       pg returns `date` columns as JS Date objects; the old daysUntil()
       stringified them (`"Wed Dec 09 2026..."`) and sliced to `"Wed Dec 09"`,
       yielding Invalid Date -> NaN. That NaN silently forced every row into
       bucket 'later' and rendered garbage overdue counts ("Overdue by 9131
       days"). Assert on the real API payload so the bug can't come back. */
    {
      const rows = [...(dashboard.json.priorities || [])];
      for (const g of dashboard.json.client_groups || []) {
        rows.push(...(g.services || []));
      }
      assert(rows.length > 0, 'no priority rows to check days_until on');

      const dated = rows.filter((r) => r.due_date);
      assert(dated.length > 0, 'no dated priority rows to check days_until on');

      for (const r of dated) {
        // NOTE: NaN serialises to null over JSON, and `NaN !== null` is TRUE,
        // so a `!== null` check alone silently passes on broken data. Check
        // both shapes explicitly and strictly.
        assert(
          r.days_until !== null && r.days_until !== undefined,
          `days_until is null/undefined for dated service "${r.service_name}" (due_date=${JSON.stringify(r.due_date)}) — likely NaN serialised to null`
        );
        assert(
          typeof r.days_until === 'number' && Number.isFinite(r.days_until),
          `days_until not a finite number for "${r.service_name}": ${JSON.stringify(r.days_until)}`
        );
      }

      // bucket must agree with days_until — the exact coupling the NaN broke.
      for (const r of dated) {
        const d = Number(r.days_until);
        const expected = d < 0 ? 'overdue' : d === 0 ? 'today' : d <= 7 ? 'week' : 'later';
        assert(
          r.bucket === expected,
          `bucket mismatch for "${r.service_name}": days_until=${d} bucket=${r.bucket} expected=${expected}`
        );
      }

      // No rendered label may contain a non-numeric overdue count.
      for (const r of rows) {
        if (r.due_label) {
          assert(
            !/NaN|undefined|Invalid/i.test(String(r.due_label)),
            `garbage due_label for "${r.service_name}": ${r.due_label}`
          );
        }
      }
      pass('days_until is a finite number and bucket agrees with it (no NaN regression)');
    }

    /* Regression guard: a client group's next_due is min(cs.due_date), which
       pg hands back as a JS Date. The old code did
       String(date).slice(0,10) -> "Wed Dec 09" -> Invalid Date -> NaN, which
       surfaced as absurd overdue counts ("Overdue by 9131 days").
       Services also serialise as full ISO timestamps, so assert the group-level
       due summary is a finite number and a clean YYYY-MM-DD. */
    {
      const groups = dashboard.json.client_groups || [];
      let checked = 0;
      for (const g of groups) {
        if (!g.next_due) continue;
        checked += 1;

        assert(
          /^\d{4}-\d{2}-\d{2}$/.test(String(g.next_due)),
          `group "${g.client_name}" next_due is not YYYY-MM-DD: ${JSON.stringify(g.next_due)}`
        );
        assert(
          g.next_due_label && !/NaN|undefined|Invalid/i.test(String(g.next_due_label)),
          `group "${g.client_name}" next_due_label is garbage: ${JSON.stringify(g.next_due_label)}`
        );
      }
      assert(checked > 0, 'no client groups with next_due to check');
      pass('client group next_due is YYYY-MM-DD with a clean label (no Date-slice bug)');
    }

    const usage = await request('/api/usage');
    assert(usage.status === 200, 'usage failed');
    const websiteRow = usage.json.services.find((row) => row.service_name === 'Website');
    assert(websiteRow && Number(websiteRow.total) === 30_000, 'usage service totals mismatch');
    assert(usage.json.totals.mine === 23_000, `usage mine expected 23000, got ${usage.json.totals.mine}`);
    assert(usage.json.totals.outsourced === 17_000, `usage outsourced expected 17000, got ${usage.json.totals.outsourced}`);
    assert(
      Math.round(usage.json.totals.software_monthly) === 3200,
      `monthly software expected 3200, got ${usage.json.totals.software_monthly}`
    );
    pass('usage normalises yearly subscriptions to monthly cost');

    /* ---------------- edits + completion ---------------- */
    const serviceId = detail.json.services[0].id;
    const patch = await request(`/api/services/${serviceId}`, {
      method: 'PATCH',
      body: { my_amount: 20000, due_date: isoOffset(4) }
    });
    assert(patch.status === 200, `service update failed (${patch.status})`);
    assert(Number(patch.json.service.total_amount) === 32_000, 'service total after edit mismatch');
    pass('service due date and amount can be edited');

    await query('UPDATE notifications SET created_at = now() WHERE client_id = $1', [client.id]);
    const complete = await request(`/api/services/${serviceId}/complete`, { method: 'POST' });
    assert(complete.status === 200 && complete.json.service.status === 'completed', 'service completion failed');
    assert(complete.json.notifications.length === 2, 'completion should queue 2 notifications');
    pass('completing a service queues completion messages');

    const afterComplete = await waitForNotificationState(
      request,
      client.id,
      notifications.length + 2
    );
    const completion = afterComplete.filter((item) => item.kind === 'completion');
    assert(completion.length === 2, `expected 2 completion notifications, got ${completion.length}`);
    assert(completion.some((item) => item.channel === 'email'), 'missing completion email');
    assert(completion.some((item) => item.channel === 'whatsapp'), 'missing completion WhatsApp');
    assert(
      afterComplete.filter((item) => item.kind === 'thank_you').length === 0,
      'thank-you note sent before all work was finished'
    );
    pass('completion notification delivered on email and WhatsApp');

    /* ---------------- thank-you note on final work ---------------- */
    const secondServiceId = detail.json.services[1].id;
    const completeSecond = await request(`/api/services/${secondServiceId}/complete`, { method: 'POST' });
    assert(completeSecond.status === 200, 'second service completion failed');
    assert(completeSecond.json.thankYou.length === 2, 'final completion should queue 2 thank-you messages');
    const afterThankYou = await waitForNotificationState(
      request,
      client.id,
      afterComplete.length + 4
    );
    const thanks = afterThankYou.filter((item) => item.kind === 'thank_you');
    assert(thanks.length === 2, `expected 2 thank-you notifications, got ${thanks.length}`);
    assert(thanks.some((item) => item.channel === 'email'), 'missing thank-you email');
    assert(thanks.some((item) => item.channel === 'whatsapp'), 'missing thank-you WhatsApp');
    const emailThankYou = thanks.find((item) => item.channel === 'email');
    const whatsappThankYou = thanks.find((item) => item.channel === 'whatsapp');
    assert(
      /heartfelt thank you/i.test(emailThankYou.subject || ''),
      'thank-you email subject copy missing'
    );
    assert(
      /heartfelt thank you/i.test(whatsappThankYou.body || ''),
      'thank-you WhatsApp copy missing'
    );
    assert(
      thanks.some((item) => item.body.includes('Website') && item.body.includes('Video')),
      'thank-you note does not personalise the services list'
    );
    assert(
      thanks.every((item) => item.payload?.quote_url?.includes('/q/')),
      'thank-you note missing the project/quote link'
    );
    const clientAfterThanks = await request(`/api/clients/${client.id}`);
    assert(clientAfterThanks.json.client.thank_you_sent_at, 'thank_you_sent_at was not recorded');
    assert(clientAfterThanks.json.client.status === 'active', 'client should remain active until moved to history');
    pass('thank-you note sent on WhatsApp and email when all work finishes');

    const beforeRepeat = afterThankYou.length;
    await request(`/api/services/${secondServiceId}/complete`, { method: 'POST' });
    await new Promise((resolve) => setTimeout(resolve, 900));
    const afterRepeat = await request(`/api/clients/${client.id}`);
    assert(afterRepeat.json.notifications.length === beforeRepeat, 're-completing sent duplicate notifications');
    assert(
      afterRepeat.json.notifications.filter((item) => item.kind === 'thank_you').length === 2,
      'thank-you note was sent twice'
    );
    pass('completion and thank-you notifications are idempotent');

    /* ---------------- settings, tax, catalogue ---------------- */
    const settings = await request('/api/settings', {
      method: 'PUT',
      body: { quote: { tax_percent: 18, tax_label: 'GST', validity_days: 20, prefix: 'QA' } }
    });
    assert(settings.status === 200 && Number(settings.json.settings.quote.tax_percent) === 18, 'settings update failed');
    pass('quotation tax settings saved');

    const taxedQuote = await request(quotePath);
    assert(taxedQuote.text.includes('49,560'), 'taxed quotation total missing (expected 49,560)');
    assert(taxedQuote.text.includes('GST'), 'tax label missing from quotation');
    pass('tax applied to live quotation', '18% GST on INR 42,000');

    const catalogCreate = await request('/api/catalog', {
      method: 'POST',
      body: { name: 'Podcast Production', category: 'Creative' }
    });
    assert(catalogCreate.status === 201, 'catalogue create failed');
    const catalog = await request('/api/catalog');
    assert(catalog.json.services.some((item) => item.name === 'Podcast Production'), 'new service missing from catalogue');
    pass('admin can add new services to the catalogue');

    /* ---------------- client history ---------------- */
    const completeClient = await request(`/api/clients/${client.id}/complete`, { method: 'POST' });
    assert(completeClient.status === 200 && completeClient.json.client.status === 'completed', 'client completion failed');
    assert(completeClient.json.thankYou === 0, 'bulk completion sent a duplicate thank-you note');
    const history = await request('/api/clients?status=completed');
    assert(history.json.clients.some((item) => item.id === client.id), 'completed client missing from history');
    const dashboardAfter = await request('/api/dashboard');
    assert(dashboardAfter.json.history.some((item) => item.id === client.id), 'completed client missing from dashboard history');
    pass('completed client retained in history');

    /* ---------------- bulk completion also thanks the client ---------------- */
    const bulkClient = await request('/api/clients', {
      method: 'POST',
      body: {
        name: 'Bulk Thank You Client',
        mobile: '9876500022',
        email: 'bulk@example.com',
        send_welcome: false,
        services: [
          {
            service_name: 'Logo',
            service_type: 'one-time',
            due_date: isoOffset(1),
            outsourced_amount: 1000,
            my_amount: 2000
          }
        ]
      }
    });
    assert(bulkClient.status === 201, 'bulk thank-you client creation failed');
    const bulkComplete = await request(`/api/clients/${bulkClient.json.client.id}/complete`, { method: 'POST' });
    assert(bulkComplete.status === 200, 'bulk client completion failed');
    assert(bulkComplete.json.thankYou === 2, 'bulk completion did not queue the thank-you note');
    assert(
      bulkComplete.json.notifications.filter((item) => item.kind === 'thank_you').length === 2,
      'bulk completion thank-you messages missing'
    );
    pass('marking a client completed directly also sends the thank-you note');

    /* ---------------- notifications + logout ---------------- */
    const notificationsResponse = await request('/api/notifications');
    assert(notificationsResponse.status === 200 && notificationsResponse.json.counts.total >= 8, 'notification centre missing messages');
    assert(notificationsResponse.json.counts.failed === 0, 'unexpected failed notifications');
    pass('notification centre lists welcome, completion and thank-you messages');

    const logout = await request('/api/auth/logout', { method: 'POST' });
    assert(logout.status === 200, 'logout failed');
    const afterLogout = await fetch(`${base}/api/dashboard`, {
      headers: { Cookie: [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ') }
    });
    assert(afterLogout.status === 401, `dashboard after logout expected 401, got ${afterLogout.status}`);
    pass('logout invalidates the session');

    /* ---------------- public website enquiry → CRM lead ---------------- */
    const enquiryPayload = {
      name: 'Website Lead Smoke',
      business: 'Smoke Web Co',
      mobile: '9876500100',
      email: 'web-lead@example.com',
      interest: 'RAG / knowledge assistant',
      data_place: 'Documents, PDFs, manuals',
      message: 'Smoke test enquiry — please ignore.',
      website: '',
      elapsed_ms: 5000
    };
    const enquiry = await request('/api/public/enquiry', { method: 'POST', body: enquiryPayload, csrf: false });
    assert(enquiry.status === 201 && enquiry.json.ok === true, `enquiry expected 201, got ${enquiry.status}`);
    const second = await request('/api/public/enquiry', {
      method: 'POST',
      body: { ...enquiryPayload, message: 'Second smoke message — should append.' },
      csrf: false
    });
    assert(second.status === 200 && second.json.duplicate === true, 'repeat enquiry was not deduped');
    const invalidEnquiry = await request('/api/public/enquiry', {
      method: 'POST',
      body: { name: 'x' },
      csrf: false
    });
    assert(invalidEnquiry.status === 422, `invalid enquiry expected 422, got ${invalidEnquiry.status}`);
    const honeypot = await request('/api/public/enquiry', {
      method: 'POST',
      body: { ...enquiryPayload, mobile: '9876500102', email: 'bot@example.com', website: 'http://spam.example' },
      csrf: false
    });
    assert(honeypot.status === 200, 'honeypot submission should answer 200');

    // The public endpoint needs no session; log back in only to inspect the lead.
    const relogin = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'smoke@example.com', password: 'SmokePass123' }
    });
    assert(relogin.status === 200, 'relogin for enquiry verification failed');
    const leads = await request('/api/clients?status=lead');
    const lead = leads.json.clients.find((item) => item.mobile === enquiryPayload.mobile);
    assert(lead && lead.lead_source === 'Website', 'website enquiry did not become a Website lead');
    assert(lead.next_follow_up_at, 'website lead has no follow-up timestamp');
    const leadDetail = await request(`/api/clients/${lead.id}`);
    assert((leadDetail.json.notifications || []).length === 0, 'website lead unexpectedly triggered notifications');
    assert((leadDetail.json.services || []).length === 0, 'website lead unexpectedly has services');
    pass('public website enquiry becomes a Website lead (deduped, no messages sent)');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await closePool().catch(() => {});
    const cleanup = new pg.Client({ connectionString: adminUrl.toString() });
    await cleanup.connect();
    await cleanup.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`).catch(() => {});
    await cleanup.end();
  }

  console.log('');
  console.log(`SMOKE TEST PASS — ${results.length} checks, isolated database removed.`);
  process.exitCode = 0;
}

main().catch(async (error) => {
  failures += 1;
  console.error('');
  console.error('SMOKE TEST FAIL:', error.message);
  console.error(error.stack?.split('\n').slice(1, 4).join('\n'));
  process.exitCode = 1;
});
