import { api } from '../api.js';
import {
  html,
  icon,
  statusBadge,
  toast,
  openModal,
  confirmDialog,
  date,
  money,
  pluralize
} from '../ui.js';

const TABS = [
  { id: 'business', label: 'Business profile', icon: 'briefcase' },
  { id: 'quote', label: 'Quotation', icon: 'receipt' },
  { id: 'messages', label: 'Message templates', icon: 'message' },
  { id: 'notifications', label: 'Notifications', icon: 'send' },
  { id: 'services', label: 'Service catalogue', icon: 'list' },
  { id: 'security', label: 'Security', icon: 'shield' },
  { id: 'data', label: 'Data & system', icon: 'database' }
];

const PLACEHOLDERS = [
  'client_name',
  'business_name',
  'company_name',
  'owner_name',
  'company_phone',
  'company_email',
  'quote_number',
  'quote_link',
  'grand_total',
  'valid_until',
  'items_summary',
  'services_list',
  'service_count',
  'engagement_total',
  'service_name',
  'due_date',
  'issue_date'
];

export default {
  async mount({ root, ctx }) {
    let data = await api('/settings');
    let catalog = (await api('/catalog?all=1')).services;
    let activeTab = 'business';

    ctx.setPageMeta({
      title: 'Settings',
      subtitle: 'Business identity, quotations, delivery channels and your catalogue.'
    });

    async function saveSettings(patch, message) {
      const result = await api('/settings', { method: 'PUT', body: patch });
      data.settings = result.settings;
      data.system = result.system;
      await ctx.reloadSettings();
      toast(message, 'success');
      paint();
    }

    function tabBusiness() {
      const b = data.settings.business || {};
      return html`
        <form id="business-form" class="stack-lg" novalidate>
          <div class="form-grid">
            <div class="field col-6">
              <label for="b-name">Business name <span class="required-mark">*</span></label>
              <input class="input" id="b-name" value="${b.name || ''}">
            </div>
            <div class="field col-6">
              <label for="b-owner">Owner / your name</label>
              <input class="input" id="b-owner" value="${b.owner_name || ''}">
            </div>
            <div class="field col-12">
              <label for="b-tagline">Tagline</label>
              <input class="input" id="b-tagline" value="${b.tagline || ''}" placeholder="e.g. AI Solutions & Software Studio">
            </div>
            <div class="field col-6">
              <label for="b-email">Business email</label>
              <input class="input" id="b-email" type="email" value="${b.email || ''}">
            </div>
            <div class="field col-6">
              <label for="b-phone">Phone / WhatsApp</label>
              <input class="input" id="b-phone" type="tel" value="${b.phone || ''}">
            </div>
            <div class="field col-6">
              <label for="b-website">Website</label>
              <input class="input" id="b-website" value="${b.website || ''}" placeholder="https://">
            </div>
            <div class="field col-6">
              <label for="b-gstin">GSTIN (optional)</label>
              <input class="input" id="b-gstin" value="${b.gstin || ''}">
            </div>
            <div class="field col-12">
              <label for="b-address">Address</label>
              <textarea class="textarea" id="b-address" rows="2">${b.address || ''}</textarea>
            </div>
            <div class="field col-4">
              <label for="b-accent">Brand accent colour</label>
              <div class="colour-field">
                <input type="color" id="b-accent" value="${b.accent || '#7c3aed'}" aria-label="Accent colour">
                <input class="input" id="b-accent-text" value="${b.accent || '#7c3aed'}" maxlength="7" aria-label="Accent hex value">
              </div>
            </div>
            <div class="field col-4">
              <label for="b-currency">Currency</label>
              <select class="select" id="b-currency">
                <option value="INR" selected>INR — Indian Rupee (₹)</option>
              </select>
            </div>
            <div class="field col-4">
              <label>Preview</label>
              <div class="accent-preview">
                <span class="brand-mark" style="background:${b.accent || '#7c3aed'}">${(b.owner_name || b.name || 'V').slice(0, 1).toUpperCase()}</span>
                <span class="muted small">Shown across the CRM, quote and emails.</span>
              </div>
            </div>
          </div>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit">${icon('check')} Save business profile</button>
          </div>
        </form>
      `;
    }

    function tabQuote() {
      const q = data.settings.quote || {};
      return html`
        <form id="quote-form" class="stack-lg" novalidate>
          <div class="form-grid">
            <div class="field col-4">
              <label for="q-prefix">Quote number prefix</label>
              <input class="input" id="q-prefix" value="${q.prefix || 'VD'}" maxlength="8">
              <p class="hint">Example: ${q.prefix || 'VD'}-2026-1001</p>
            </div>
            <div class="field col-4">
              <label for="q-validity">Validity (days)</label>
              <input class="input" id="q-validity" type="number" min="1" max="180" value="${q.validity_days ?? 15}">
            </div>
            <div class="field col-4">
              <label for="q-tax">Tax % (${q.tax_label || 'GST'})</label>
              <div class="row">
                <input class="input" id="q-tax" type="number" min="0" max="100" step="0.5" value="${q.tax_percent ?? 0}">
                <button class="btn btn-outline" type="button" id="q-tax-help" title="Tax label">${icon('edit')}</button>
              </div>
            </div>
            <div class="field col-4">
              <label for="q-tax-label">Tax label</label>
              <input class="input" id="q-tax-label" value="${q.tax_label || 'GST'}">
            </div>
            <div class="field col-12">
              <label for="q-intro">Quotation intro</label>
              <textarea class="textarea" id="q-intro" rows="3">${q.intro || ''}</textarea>
              <p class="hint">Appears under “Prepared for” on the client quotation.</p>
            </div>
            <div class="field col-12">
              <label for="q-terms">Terms &amp; conditions</label>
              <textarea class="textarea" id="q-terms" rows="5">${q.terms || ''}</textarea>
            </div>
            <div class="field col-12">
              <label for="q-payment">Payment terms</label>
              <textarea class="textarea" id="q-payment" rows="3">${q.payment_terms || ''}</textarea>
            </div>
          </div>
          <div class="callout">
            ${icon('receipt')}
            <div>Quotations are generated automatically and sent to the client when a client is created. They stay live at the client’s private link.</div>
          </div>
          <div class="form-actions">
            <button class="btn btn-primary" type="submit">${icon('check')} Save quotation settings</button>
          </div>
        </form>
      `;
    }

    function templateField({ id, label, value, rows = 7, hint }) {
      return html`
        <div class="field">
          <label for="${id}">${label}</label>
          <textarea class="textarea code-textarea" id="${id}" rows="${rows}">${value || ''}</textarea>
          ${hint ? html`<p class="hint">${hint}</p>` : ''}
        </div>
      `;
    }

    function tabMessages() {
      const n = data.settings.notifications || {};
      return html`
        <form id="messages-form" class="stack-lg" novalidate>
          <div class="callout">
            ${icon('sparkles')}
            <div>
              <strong>Placeholders</strong> are replaced with live client and quotation data. Click one to copy it.
              <div class="chip-list mt-1">
                ${PLACEHOLDERS.map((placeholder) => html`<button type="button" class="chip placeholder-chip" data-placeholder="{{${placeholder}}}">{{${placeholder}}}</button>`)}
              </div>
            </div>
          </div>

          <div class="template-section">
            <div class="template-head">
              <span class="template-badge">Welcome + quotation</span>
              <p class="muted small">Sent automatically when a new client is added.</p>
            </div>
            <div class="field">
              <label for="m-welcome-subject">Email subject</label>
              <input class="input" id="m-welcome-subject" value="${n.welcome_email_subject || ''}">
            </div>
            ${templateField({ id: 'm-welcome-email', label: 'Email body', value: n.welcome_email_body, rows: 9 })}
            ${templateField({ id: 'm-welcome-wa', label: 'WhatsApp message', value: n.welcome_whatsapp, rows: 9, hint: 'Keep this short — WhatsApp cuts off long messages. The quote link is included automatically in the template.' })}
          </div>

          <div class="template-section">
            <div class="template-head">
              <span class="template-badge success">Work completion</span>
              <p class="muted small">Sent automatically when you mark a work item complete.</p>
            </div>
            <div class="field">
              <label for="m-completion-subject">Email subject</label>
              <input class="input" id="m-completion-subject" value="${n.completion_email_subject || ''}">
            </div>
            ${templateField({ id: 'm-completion-email', label: 'Email body', value: n.completion_email_body, rows: 8 })}
            ${templateField({ id: 'm-completion-wa', label: 'WhatsApp message', value: n.completion_whatsapp, rows: 7 })}
          </div>

          <div class="template-section">
            <div class="template-head">
              <span class="template-badge">Thank-you note</span>
              <p class="muted small">Sent once, when every piece of the client’s work is finished.</p>
            </div>
            <div class="field">
              <label for="m-thankyou-subject">Email subject</label>
              <input class="input" id="m-thankyou-subject" value="${n.thank_you_email_subject || ''}">
            </div>
            ${templateField({ id: 'm-thankyou-email', label: 'Email body', value: n.thank_you_email_body, rows: 12, hint: 'A personal note goes a long way. {{services_list}} becomes “Instagram, Website and Video”, and {{engagement_total}} becomes the final total.' })}
            ${templateField({ id: 'm-thankyou-wa', label: 'WhatsApp message', value: n.thank_you_whatsapp, rows: 10 })}
          </div>

          <div class="form-actions">
            <button class="btn btn-primary" type="submit">${icon('check')} Save message templates</button>
          </div>
        </form>
      `;
    }

    function providerCard({ title, iconName, info }) {
      const ready = info?.ready;
      const simulated = info?.simulated;
      return html`
        <div class="provider-card">
          <div class="provider-top">
            <span class="provider-icon">${icon(iconName)}</span>
            <div>
              <strong>${title}</strong>
              <p>${info?.label || 'Not configured'}</p>
            </div>
            ${simulated
              ? html`<span class="badge badge-info">Preview</span>`
              : ready
                ? html`<span class="badge badge-success">Ready</span>`
                : html`<span class="badge badge-warning">Setup</span>`}
          </div>
          <p class="provider-hint">${info?.hint || ''}</p>
          ${simulated
            ? html`<p class="provider-foot">Messages are saved in Notification centre with a one-tap send link.</p>`
            : ''}
        </div>
      `;
    }

    function describeBaseUrl(url) {
      try {
        const parsed = new URL(url);
        const host = parsed.hostname;
        const isLocal =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === '::1' ||
          /^10\./.test(host) ||
          /^192\.168\./.test(host) ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(host);
        if (isLocal) {
          return {
            tone: 'warning',
            label: host === 'localhost' || host === '127.0.0.1' ? 'This laptop only' : 'LAN only',
            hint: 'Clients can only open this link on the same network. Set APP_URL to a public HTTPS URL before sending links to clients.'
          };
        }
        if (parsed.protocol === 'https:') {
          return { tone: 'success', label: 'Public HTTPS', hint: 'Quotation links are reachable by clients anywhere.' };
        }
        return {
          tone: 'warning',
          label: 'Public HTTP — not secure',
          hint: 'Use HTTPS (a tunnel or reverse proxy) before sharing quotation links with clients.'
        };
      } catch {
        return { tone: 'danger', label: 'Invalid URL', hint: 'Check APP_URL in .env.' };
      }
    }

    function tabNotifications() {
      const n = data.settings.notifications || {};
      const providers = data.system.providers || {};
      const baseUrl = describeBaseUrl(data.system.appUrl || '');
      const telegramIds = Array.isArray(n.telegram_chat_ids) ? n.telegram_chat_ids.join(', ') : '';
      return html`
        <div class="stack-lg">
          <div class="provider-grid">
            ${providerCard({ title: 'Email delivery', iconName: 'mail', info: providers.email })}
            ${providerCard({ title: 'WhatsApp delivery', iconName: 'whatsapp', info: providers.whatsapp })}
            ${providerCard({ title: 'Telegram alerts', iconName: 'send', info: providers.telegram })}
          </div>

          <div class="callout callout-warning">
            ${icon('alert')}
            <div>
              <strong>How delivery works</strong>
              <p>Choose a channel mode in <code>.env</code> and restart the app. Email supports SMTP (e.g. Gmail app password) or Resend. WhatsApp supports Meta Cloud API or Twilio. See the README for exact values.</p>
            </div>
          </div>

          <form id="notification-settings-form" class="stack">
            <div class="setting-row">
              <div>
                <strong>Welcome &amp; quotation on new client</strong>
                <p class="hint">Queue email and WhatsApp messages automatically when a client is created.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="n-welcome" ${n.notify_welcome_on_create !== false ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="setting-row">
              <div>
                <strong>Completion message on work done</strong>
                <p class="hint">Notify the client when you complete one of their work items.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="n-completion" ${n.notify_on_completion !== false ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="setting-row">
              <div>
                <strong>Thank-you note when all work is finished</strong>
                <p class="hint">Send a warm thank-you note on WhatsApp and email once every piece of the client’s work is complete. Sent once per engagement.</p>
              </div>
              <label class="switch">
                <input type="checkbox" id="n-thankyou" ${n.notify_thank_you_on_completion !== false ? 'checked' : ''}>
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="template-section">
              <div class="template-head">
                <span class="template-badge">Telegram alerts</span>
                <p class="muted small">Real-time team alerts on your phone.</p>
              </div>
              <div class="setting-row">
                <div>
                  <strong>Enable Telegram alerts</strong>
                  <p class="hint">Requires TELEGRAM_CRM_BOT_TOKEN in .env.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="n-telegram-enabled" ${n.telegram_enabled === true ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="field">
                <label for="n-telegram-chat-ids">Chat IDs</label>
                <input class="input" id="n-telegram-chat-ids" value="${telegramIds}" placeholder="123456789, -1001234567890">
                <p class="hint">Your Telegram user ID, or a group ID starting with a minus. Message the bot once first so it can reach you.</p>
              </div>
              <div class="setting-row">
                <div>
                  <strong>New website enquiries</strong>
                  <p class="hint">Instant alert when a form submission becomes a lead.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="n-telegram-enquiry" ${n.telegram_alert_enquiries !== false ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="setting-row">
                <div>
                  <strong>Lead follow-up digest</strong>
                  <p class="hint">Mirror the reminder email on the same schedule.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="n-telegram-leads" ${n.telegram_alert_lead_digest !== false ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="setting-row">
                <div>
                  <strong>Daily due digest</strong>
                  <p class="hint">Once a day at the reminder hour: services and tasks overdue or due today.</p>
                </div>
                <label class="switch">
                  <input type="checkbox" id="n-telegram-due" ${n.telegram_alert_due_digest !== false ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
              <div class="form-actions">
                <button class="btn btn-outline" type="button" id="telegram-test">${icon('send')} Send test alert</button>
              </div>
            </div>

            <div class="form-actions">
              <button class="btn btn-primary" type="submit">${icon('check')} Save notification switches</button>
            </div>
          </form>

          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Send a test message</h3>
              <p class="card-subtitle">Check your SMTP / WhatsApp setup with a real message.</p>
              <form id="test-notification-form" class="test-form">
                <div class="field">
                  <label for="test-channel">Channel</label>
                  <select class="select" id="test-channel">
                    <option value="email">Email</option>
                    <option value="whatsapp">WhatsApp</option>
                  </select>
                </div>
                <div class="field grow">
                  <label for="test-recipient">Recipient</label>
                  <input class="input" id="test-recipient" placeholder="you@email.com or +91 98765 43210">
                </div>
                <button class="btn btn-secondary" type="submit">${icon('send')} Send test</button>
              </form>
              <div id="test-result" class="test-result" hidden></div>
            </div>
          </div>

          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Quotation links</h3>
              <p class="card-subtitle">Clients open their quotation at this base URL.</p>
              <div class="row wrap">
                <code class="code-pill">${data.system.appUrl}/q/&lt;private-token&gt;</code>
                <span class="badge badge-${baseUrl.tone}">${baseUrl.label}</span>
              </div>
              <p class="hint mt-1">${baseUrl.hint}</p>
            </div>
          </div>
        </div>
      `;
    }

    function tabServices() {
      return html`
        <div class="stack-lg">
          <form id="catalog-add-form" class="catalog-add">
            <div class="field grow">
              <label for="c-name">Add a service</label>
              <input class="input" id="c-name" placeholder="e.g. Podcast production, Influencer campaign, Google Ads">
            </div>
            <div class="field">
              <label for="c-category">Category</label>
              <input class="input" id="c-category" list="category-list" placeholder="Creative">
              <datalist id="category-list">
                ${[...new Set(catalog.map((item) => item.category).filter(Boolean))].map((category) => html`<option value="${category}"></option>`)}
              </datalist>
            </div>
            <button class="btn btn-primary" type="submit">${icon('plus')} Add to catalogue</button>
          </form>

          <div class="catalog-list">
            ${catalog.map(
              (item) => html`
                <div class="catalog-row ${item.is_active ? '' : 'inactive'}">
                  <span class="catalog-icon">${icon(item.is_system ? 'sparkles' : 'package')}</span>
                  <div class="catalog-main">
                    <strong>${item.name}</strong>
                    <small>${item.category || 'General'} · ${item.use_count || 0} ${pluralize(item.use_count || 0, 'work item')}${item.is_system ? ' · default' : ''}</small>
                  </div>
                  <span class="badge ${item.is_active ? 'badge-success' : 'badge-muted'}">${item.is_active ? 'Active' : 'Hidden'}</span>
                  <label class="switch" title="${item.is_active ? 'Hide from new quotations' : 'Show in catalogue'}">
                    <input type="checkbox" data-catalog-toggle="${item.id}" ${item.is_active ? 'checked' : ''}>
                    <span class="switch-track"></span>
                  </label>
                  <button class="icon-btn sm danger" type="button" data-catalog-delete="${item.id}" title="Archive service">${icon('trash')}</button>
                </div>
              `
            )}
          </div>
          <p class="hint">Hiding a service keeps it on existing clients but removes it from the dropdown. Custom services can also be typed directly on a client without saving them here.</p>
        </div>
      `;
    }

    function tabSecurity() {
      return html`
        <div class="settings-columns">
          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Admin profile</h3>
              <p class="card-subtitle">Shown in the sidebar and on quotations.</p>
              <form id="profile-form" class="stack mt-2">
                <div class="field">
                  <label for="p-name">Name</label>
                  <input class="input" id="p-name" value="${ctx.user?.name || ''}">
                </div>
                <div class="field">
                  <label for="p-email">Email (sign-in)</label>
                  <input class="input" id="p-email" type="email" value="${ctx.user?.email || ''}">
                </div>
                <div class="form-actions">
                  <button class="btn btn-primary" type="submit">${icon('check')} Save profile</button>
                </div>
              </form>
            </div>
          </div>

          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Change password</h3>
              <p class="card-subtitle">Use at least 8 characters with a letter and a number.</p>
              <form id="password-form" class="stack mt-2">
                <div class="field">
                  <label for="pw-current">Current password</label>
                  <input class="input" id="pw-current" type="password" autocomplete="current-password">
                </div>
                <div class="field">
                  <label for="pw-new">New password</label>
                  <input class="input" id="pw-new" type="password" autocomplete="new-password">
                </div>
                <div class="field">
                  <label for="pw-confirm">Confirm new password</label>
                  <input class="input" id="pw-confirm" type="password" autocomplete="new-password">
                  <p class="field-error" id="pw-error"></p>
                </div>
                <div class="form-actions">
                  <button class="btn btn-primary" type="submit">${icon('shield')} Update password</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      `;
    }

    function tabData() {
      const system = data.system;
      return html`
        <div class="settings-columns">
          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">System status</h3>
              <dl class="meta-list mt-2">
                <div class="meta-row"><dt>Database</dt><dd>${system.database?.connected ? html`<span class="badge badge-success">Connected</span>` : html`<span class="badge badge-danger">Disconnected</span>`}</dd></div>
                <div class="meta-row"><dt>App version</dt><dd>${system.version}</dd></div>
                <div class="meta-row"><dt>Environment</dt><dd>${system.environment}</dd></div>
                <div class="meta-row"><dt>Admin users</dt><dd>${system.users}</dd></div>
                <div class="meta-row"><dt>Quotation base URL</dt><dd class="tiny">${system.appUrl}</dd></div>
                <div class="meta-row"><dt>Sample clients</dt><dd>${system.sampleClients}</dd></div>
              </dl>
            </div>
          </div>

          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Sample data</h3>
              <p class="card-subtitle">The demo clients let you explore dashboards. Remove them before you start adding real clients.</p>
              ${system.sampleClients > 0
                ? html`<button class="btn btn-danger mt-2" type="button" id="remove-samples">${icon('trash')} Remove ${system.sampleClients} sample ${pluralize(system.sampleClients, 'client')}</button>`
                : html`<p class="badge badge-success mt-2">No sample clients in the workspace</p>`}
            </div>
          </div>

          <div class="card card-tight">
            <div class="card-body">
              <h3 class="card-title">Backups</h3>
              <p class="card-subtitle">Your data lives in PostgreSQL. Back it up regularly.</p>
              <p class="hint mt-1">Use <code class="code-pill">pg_dump</code> or the start/stop scripts in the README. For a hosted deployment, enable automated database backups from your provider.</p>
              <button class="btn btn-outline mt-2" type="button" id="show-backup-help">${icon('database')} Backup command</button>
            </div>
          </div>
        </div>
      `;
    }

    const TAB_RENDERERS = {
      business: tabBusiness,
      quote: tabQuote,
      messages: tabMessages,
      notifications: tabNotifications,
      services: tabServices,
      security: tabSecurity,
      data: tabData
    };

    const TAB_SUBTITLES = {
      business: 'How your studio appears on quotations and emails.',
      quote: 'Numbering, validity, tax and terms for every quotation.',
      messages: 'The exact words your clients receive on WhatsApp and email.',
      notifications: 'Delivery channels, switches and a test message.',
      services: 'Manage the services you offer. Add anything missing from the default list.',
      security: 'Your sign-in details and password.',
      data: 'Database health, sample data and backups.'
    };

    function paint() {
      const tab = TABS.find((item) => item.id === activeTab) || TABS[0];
      root.innerHTML = html`
        <div class="page settings-page">
          <div class="page-intro">
            <div>
              <p class="eyebrow">Configuration</p>
              <h2>Settings</h2>
              <p>Set up your studio once — every quotation and message uses these details.</p>
            </div>
          </div>

          <div class="settings-layout">
            <nav class="settings-nav" aria-label="Settings sections">
              ${TABS.map(
                (item) => html`
                  <button type="button" class="settings-nav-link ${item.id === activeTab ? 'active' : ''}" data-tab="${item.id}">
                    ${icon(item.icon)}
                    <span>${item.label}</span>
                  </button>
                `
              )}
            </nav>

            <section class="card settings-panel">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">${tab.label}</h3>
                  <p class="card-subtitle">${TAB_SUBTITLES[tab.id] || ''}</p>
                </div>
              </div>
              <div class="card-body">
                ${TAB_RENDERERS[tab.id]()}
              </div>
            </section>
          </div>
        </div>
      `;

      bindTab(tab.id);
    }

    function bindTab(tabId) {
      root.querySelectorAll('[data-tab]').forEach((button) => {
        button.addEventListener('click', () => {
          activeTab = button.dataset.tab;
          paint();
        });
      });

      if (tabId === 'business') {
        const color = root.querySelector('#b-accent');
        const hex = root.querySelector('#b-accent-text');
        color?.addEventListener('input', () => {
          hex.value = color.value;
          document.documentElement.style.setProperty('--accent', color.value);
        });
        hex?.addEventListener('input', () => {
          if (/^#[0-9a-f]{6}$/i.test(hex.value)) {
            color.value = hex.value;
            document.documentElement.style.setProperty('--accent', hex.value);
          }
        });
        root.querySelector('#business-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const payload = {
            business: {
              name: root.querySelector('#b-name').value.trim(),
              owner_name: root.querySelector('#b-owner').value.trim(),
              tagline: root.querySelector('#b-tagline').value.trim(),
              email: root.querySelector('#b-email').value.trim(),
              phone: root.querySelector('#b-phone').value.trim(),
              website: root.querySelector('#b-website').value.trim(),
              gstin: root.querySelector('#b-gstin').value.trim(),
              address: root.querySelector('#b-address').value.trim(),
              accent: root.querySelector('#b-accent-text').value.trim(),
              currency: 'INR'
            }
          };
          try {
            await saveSettings(payload, 'Business profile saved.');
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      }

      if (tabId === 'quote') {
        root.querySelector('#quote-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const payload = {
            quote: {
              prefix: root.querySelector('#q-prefix').value.trim(),
              validity_days: Number(root.querySelector('#q-validity').value) || 15,
              tax_percent: Number(root.querySelector('#q-tax').value) || 0,
              tax_label: root.querySelector('#q-tax-label').value.trim(),
              intro: root.querySelector('#q-intro').value.trim(),
              terms: root.querySelector('#q-terms').value.trim(),
              payment_terms: root.querySelector('#q-payment').value.trim()
            }
          };
          try {
            await saveSettings(payload, 'Quotation settings saved.');
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      }

      if (tabId === 'messages') {
        root.querySelectorAll('[data-placeholder]').forEach((chip) => {
          chip.addEventListener('click', async () => {
            const value = chip.dataset.placeholder.replace(/[{}]/g, '');
            try {
              await navigator.clipboard.writeText(`{{${value}}}`);
              toast(`{{${value}}} copied.`, 'success');
            } catch {
              toast(`Placeholder: {{${value}}}`, 'info');
            }
          });
        });
        root.querySelector('#messages-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const payload = {
            notifications: {
              welcome_email_subject: root.querySelector('#m-welcome-subject').value.trim(),
              welcome_email_body: root.querySelector('#m-welcome-email').value,
              welcome_whatsapp: root.querySelector('#m-welcome-wa').value,
              completion_email_subject: root.querySelector('#m-completion-subject').value.trim(),
              completion_email_body: root.querySelector('#m-completion-email').value,
              completion_whatsapp: root.querySelector('#m-completion-wa').value,
              thank_you_email_subject: root.querySelector('#m-thankyou-subject').value.trim(),
              thank_you_email_body: root.querySelector('#m-thankyou-email').value,
              thank_you_whatsapp: root.querySelector('#m-thankyou-wa').value
            }
          };
          try {
            await saveSettings(payload, 'Message templates saved.');
          } catch (error) {
            toast(error.message, 'error');
          }
        });
      }

      if (tabId === 'notifications') {
        root.querySelector('#notification-settings-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const payload = {
            notifications: {
              notify_welcome_on_create: root.querySelector('#n-welcome').checked,
              notify_on_completion: root.querySelector('#n-completion').checked,
              notify_thank_you_on_completion: root.querySelector('#n-thankyou').checked,
              telegram_enabled: root.querySelector('#n-telegram-enabled').checked,
              telegram_chat_ids: root
                .querySelector('#n-telegram-chat-ids')
                .value.split(',')
                .map((value) => value.trim())
                .filter(Boolean),
              telegram_alert_enquiries: root.querySelector('#n-telegram-enquiry').checked,
              telegram_alert_lead_digest: root.querySelector('#n-telegram-leads').checked,
              telegram_alert_due_digest: root.querySelector('#n-telegram-due').checked
            }
          };
          try {
            await saveSettings(payload, 'Notification switches saved.');
          } catch (error) {
            toast(error.message, 'error');
          }
        });

        root.querySelector('#test-notification-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const channel = root.querySelector('#test-channel').value;
          const recipient = root.querySelector('#test-recipient').value.trim();
          const result = root.querySelector('#test-result');
          if (!recipient) {
            toast('Enter a recipient first.', 'error');
            return;
          }
          const button = event.currentTarget.querySelector('button[type="submit"]');
          button.disabled = true;
          try {
            const response = await api('/settings/test-notification', {
              method: 'POST',
              body: { channel, recipient }
            });
            const notification = response.notification;
            result.hidden = false;
            result.innerHTML = html`
              <div class="callout ${notification.status === 'failed' ? 'callout-danger' : 'callout-success'}">
                ${icon(notification.status === 'failed' ? 'alert' : 'check-circle')}
                <div>
                  <strong>${notification.status === 'failed' ? 'Delivery failed' : notification.status === 'sent' ? 'Message sent' : 'Test message prepared'}</strong>
                  <p>${notification.error || `Status: ${notification.status}. Open Notification centre to view it.`}</p>
                  <a class="btn btn-ghost btn-sm mt-1" href="#/notifications">Open Notification centre</a>
                </div>
              </div>
            `.toString();
            toast('Test message processed.', notification.status === 'failed' ? 'error' : 'success');
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            button.disabled = false;
          }
        });

        root.querySelector('#telegram-test')?.addEventListener('click', async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const response = await api('/settings/test-telegram', { method: 'POST' });
            const alert = response.alert || {};
            toast(
              alert.status === 'sent' ? 'Telegram test sent.' : `Telegram: ${alert.error || alert.status || 'queued'}`,
              alert.status === 'sent' ? 'success' : 'error'
            );
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            button.disabled = false;
          }
        });
      }

      if (tabId === 'services') {
        root.querySelector('#catalog-add-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const name = root.querySelector('#c-name').value.trim();
          if (!name) {
            toast('Enter a service name.', 'error');
            return;
          }
          try {
            await api('/catalog', {
              method: 'POST',
              body: { name, category: root.querySelector('#c-category').value.trim() || 'General' }
            });
            catalog = (await api('/catalog?all=1')).services;
            ctx.invalidateCatalog();
            toast('Service added to your catalogue.', 'success');
            paint();
          } catch (error) {
            toast(error.message, 'error');
          }
        });

        root.querySelectorAll('[data-catalog-toggle]').forEach((toggle) => {
          toggle.addEventListener('change', async () => {
            try {
              await api(`/catalog/${toggle.dataset.catalogToggle}`, {
                method: 'PATCH',
                body: { is_active: toggle.checked }
              });
              catalog = (await api('/catalog?all=1')).services;
              toast(toggle.checked ? 'Service visible in catalogue.' : 'Service hidden from new quotations.', 'success');
            } catch (error) {
              toast(error.message, 'error');
              toggle.checked = !toggle.checked;
            }
          });
        });

        root.querySelectorAll('[data-catalog-delete]').forEach((button) => {
          button.addEventListener('click', async () => {
            const item = catalog.find((entry) => entry.id === button.dataset.catalogDelete);
            if (!item) return;
            const confirmed = await confirmDialog({
              title: 'Archive service?',
              message: `Archive “${item.name}”? It will be hidden from new work but kept on existing clients.`,
              confirmText: 'Archive service',
              tone: 'danger'
            });
            if (!confirmed) return;
            try {
              await api(`/catalog/${item.id}`, { method: 'DELETE' });
              catalog = (await api('/catalog?all=1')).services;
              toast('Service archived.', 'success');
              paint();
            } catch (error) {
              toast(error.message, 'error');
            }
          });
        });
      }

      if (tabId === 'security') {
        root.querySelector('#profile-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          try {
            const result = await api('/auth/profile', {
              method: 'PATCH',
              body: {
                name: root.querySelector('#p-name').value.trim(),
                email: root.querySelector('#p-email').value.trim()
              }
            });
            ctx.setUser(result.user);
            toast('Profile updated.', 'success');
          } catch (error) {
            toast(error.message, 'error');
          }
        });

        root.querySelector('#password-form')?.addEventListener('submit', async (event) => {
          event.preventDefault();
          const current = root.querySelector('#pw-current').value;
          const next = root.querySelector('#pw-new').value;
          const confirm = root.querySelector('#pw-confirm').value;
          const errorNode = root.querySelector('#pw-error');
          errorNode.textContent = '';
          if (next.length < 8 || !/[A-Za-z]/.test(next) || !/\d/.test(next)) {
            errorNode.textContent = 'Use at least 8 characters with a letter and a number.';
            return;
          }
          if (next !== confirm) {
            errorNode.textContent = 'The new passwords do not match.';
            return;
          }
          try {
            await api('/auth/password', { method: 'POST', body: { current_password: current, new_password: next } });
            toast('Password updated. Other sessions were signed out.', 'success');
            root.querySelector('#password-form').reset();
          } catch (error) {
            errorNode.textContent = error.message;
          }
        });
      }

      if (tabId === 'data') {
        root.querySelector('#remove-samples')?.addEventListener('click', async () => {
          const confirmed = await confirmDialog({
            title: 'Remove sample data?',
            message: `Delete all ${data.system.sampleClients} sample clients, their work and messages?`,
            detail: 'Real clients are never touched. This cannot be undone.',
            confirmText: 'Remove sample data',
            tone: 'danger'
          });
          if (!confirmed) return;
          try {
            const result = await api('/settings/sample-data', { method: 'DELETE' });
            toast(`${result.removedClients} sample clients removed.`, 'success');
            data = await api('/settings');
            await ctx.reloadSettings();
            paint();
          } catch (error) {
            toast(error.message, 'error');
          }
        });
        root.querySelector('#show-backup-help')?.addEventListener('click', () => {
          const modal = openModal({
            title: 'Back up your database',
            subtitle: 'Run this from the project folder on your laptop',
            body: html`
              <p class="muted">Stop the app first, then run:</p>
              <pre class="code-block">"C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe" ^
  -h 127.0.0.1 -p 5434 -U crm_admin -d eneru_crm ^
  -F c -f backup-%DATE%.dump</pre>
              <p class="hint">Restore with <code>pg_restore</code>. For hosted Postgres, use your provider’s automated backups instead.</p>
            `,
            footer: html`<button class="btn btn-primary" type="button" data-close>Got it</button>`
          });
          modal.element.querySelector('[data-close]')?.addEventListener('click', () => modal.close());
        });
      }
    }

    paint();
  }
};
