import { api } from '../api.js';
import {
  html,
  icon,
  money,
  date,
  dateTime,
  relativeTime,
  statusBadge,
  priorityBadge,
  statCard,
  emptyState,
  avatar,
  dueMeta,
  openModal,
  confirmDialog,
  toast,
  copyText,
  toDatetimeLocal,
  pluralize,
  safeExternalUrl,
  initials,
  markdown
} from '../ui.js';
import { showNotificationPreview } from './notification-preview.js';

const SERVICE_TYPES = [
  { value: 'one-time', label: 'One-time' },
  { value: 'short-term', label: 'Short-term' },
  { value: 'long-term', label: 'Long-term' },
  { value: 'monthly', label: 'Monthly retainer' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'daily', label: 'Daily' }
];

const SERVICE_STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' }
];

const PRIORITIES = [
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
  { value: 'low', label: 'Low' }
];

const BILLING_CYCLES = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'one-time', label: 'One-time' },
  { value: 'weekly', label: 'Weekly' }
];

const BILLING_MODES = [
  { value: 'subscription', label: 'Subscription' },
  { value: 'usage', label: 'Pay-as-you-go' },
  { value: 'both', label: 'Subscription + usage' }
];

const PURCHASE_MODES = ['usage', 'both'];

const ACTIVITY_ICONS = [
  [/completed/i, 'check-circle'],
  [/welcome|quote|notification/i, 'send'],
  [/meeting/i, 'calendar'],
  [/software/i, 'package'],
  [/created|added/i, 'users'],
  [/deleted|removed/i, 'trash'],
  [/settings|catalog/i, 'settings']
];

function activityIcon(action) {
  for (const [pattern, name] of ACTIVITY_ICONS) if (pattern.test(action || '')) return name;
  return 'activity';
}

function waHref(mobile) {
  let digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`;
  return digits ? `https://wa.me/${digits}` : null;
}

function optionList(options, selected) {
  return options.map(
    (option) => html`<option value="${option.value}" ${option.value === selected ? 'selected' : ''}>${option.label}</option>`
  );
}

function typeLabel(value) {
  return SERVICE_TYPES.find((item) => item.value === value)?.label || value;
}

function cycleLabel(value) {
  return BILLING_CYCLES.find((item) => item.value === value)?.label || value;
}

function billingModeLabel(value) {
  return BILLING_MODES.find((item) => item.value === value)?.label || 'Subscription';
}

// One-line cost summary for a software line. A pure pay-as-you-go tool has no
// recurring charge, so it must not render "₹0 · Monthly" — that reads as a free
// subscription rather than usage-only billing.
function softwareBillingSummary(item) {
  const mode = item.billing_mode || 'subscription';
  const parts = [];
  if (mode === 'usage') {
    parts.push('Pay-as-you-go');
  } else {
    parts.push(`${money(item.subscription_amount)} · ${cycleLabel(item.billing_cycle)}`);
    if (mode === 'both') parts.push('+ usage');
  }
  if (item.purchase_count) {
    parts.push(`${money(item.purchase_total)} across ${item.purchase_count} ${item.purchase_count === 1 ? 'purchase' : 'purchases'}`);
  }
  if (item.vendor_name) parts.push(item.vendor_name);
  return parts.join(' · ');
}

function taskProgress(tasks) {
  const done = tasks.filter((task) => task.done).length;
  const percent = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return html`
    <div class="task-progress" role="progressbar" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${tasks.length}">
      <div class="task-progress-bar"><span style="width:${percent}%"></span></div>
      <small>${done} of ${tasks.length} done</small>
    </div>
  `;
}

/* Journal open/closed state is remembered per service so the notepad does not
   re-collapse every time the client page reloads. Collapsed by default. */
const JOURNAL_STATE_KEY = 'eneru.journal.open';

function journalExpanded(serviceId) {
  try {
    const raw = localStorage.getItem(JOURNAL_STATE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return Boolean(map[serviceId]);
  } catch {
    return false;
  }
}

function setJournalExpanded(serviceId, open) {
  try {
    const raw = localStorage.getItem(JOURNAL_STATE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (open) map[serviceId] = true;
    else delete map[serviceId];
    localStorage.setItem(JOURNAL_STATE_KEY, JSON.stringify(map));
  } catch {
    /* localStorage unavailable (private mode) — panel still toggles this view */
  }
}

function workCard(service) {
  const due = dueMeta(service.due_date);
  const isDone = service.status === 'completed';
  const isCancelled = service.status === 'cancelled';
  const software = service.software || [];
  const tasks = service.tasks || [];
  const journal = service.journal || [];
  const journalCount = service.journal_count ?? journal.length;
  const journalOpen = journalExpanded(service.id);

  return html`
    <article class="work-card status-${service.status}">
      <div class="work-head">
        <span class="work-dot ${service.status}"></span>
        <div class="work-title">
          <h4>${service.short_name || service.service_name}</h4>
          ${service.short_name
            ? html`<p class="work-subtitle">${service.service_name}</p>`
            : ''}
          <div class="work-tags">
            ${statusBadge(service.status)}
            ${priorityBadge(service.priority)}
            <span class="chip">${typeLabel(service.service_type)}</span>
            ${service.vendor_name ? html`<span class="chip chip-accent">${icon('briefcase')} ${service.vendor_name}</span>` : ''}
          </div>
        </div>
        <div class="work-head-right">
          ${service.due_date
            ? html`<span class="badge ${isDone || isCancelled ? 'badge-muted' : due.badgeClass}">${isDone ? `Due ${date(service.due_date)}` : due.label}</span>`
            : html`<span class="badge badge-muted">No due date</span>`}
        </div>
      </div>

      <div class="work-money">
        <div class="work-money-cell">
          <span>Outsourced</span>
          <strong class="tabular">${money(service.outsourced_amount)}</strong>
          <small>${service.vendor_name || 'In-house'}</small>
        </div>
        <div class="work-money-cell">
          <span>My amount</span>
          <strong class="tabular">${money(service.my_amount)}</strong>
          <small>Studio margin</small>
        </div>
        <div class="work-money-cell total">
          <span>Total quote</span>
          <strong class="tabular">${money(service.total_amount)}</strong>
          <small>${isDone ? `Completed ${date(service.completed_at)}` : service.due_date ? `Due ${date(service.due_date)}` : 'No due date'}</small>
        </div>
        <div class="work-actions">
          ${isDone
            ? html`<button class="btn btn-outline btn-sm" type="button" data-action="reopen-service" data-id="${service.id}">${icon('refresh')} Reopen</button>`
            : html`<button class="btn btn-secondary btn-sm" type="button" data-action="complete-service" data-id="${service.id}">${icon('check')} Mark complete</button>`}
          <button class="icon-btn sm" type="button" data-action="edit-service" data-id="${service.id}" title="Edit work">${icon('edit')}</button>
          <button class="icon-btn sm danger" type="button" data-action="delete-service" data-id="${service.id}" title="Delete work">${icon('trash')}</button>
        </div>
      </div>

      ${service.notes ? html`<div class="work-notes markdown-body">${markdown(service.notes)}</div>` : ''}

      <div class="software-block">
        <div class="software-head">
          <span class="software-title">${icon('package')} Software & subscriptions
            ${software.length ? html`<span class="chip tiny-chip">${software.length}</span>` : ''}
          </span>
          <button class="btn btn-ghost btn-sm" type="button" data-action="add-software" data-id="${service.id}">
            ${icon('plus')} Add
          </button>
        </div>
        ${software.length
          ? html`<div class="software-list">
              ${software.map(
                (item) => html`
                  <div class="software-item">
                    <div class="software-item-main">
                      <strong>${item.software_name}</strong>
                      <small>
                        ${softwareBillingSummary(item)}
                      </small>
                    </div>
                    <div class="software-item-actions">
                      ${item.billing_mode === 'usage' || item.billing_mode === 'both'
                        ? html`<button class="btn btn-ghost btn-sm sw-usage-btn" type="button" data-action="software-purchases" data-id="${item.id}" data-name="${item.software_name}" title="Record usage purchases">
                            ${icon('receipt')} Usage${item.purchase_count ? html` <span class="chip tiny-chip">${money(item.purchase_total)}</span>` : ''}
                          </button>`
                        : ''}
                      <button class="icon-btn sm" type="button" data-action="edit-software" data-id="${item.id}" title="Edit software">${icon('edit')}</button>
                      <button class="icon-btn sm danger" type="button" data-action="delete-software" data-id="${item.id}" title="Remove software">${icon('trash')}</button>
                    </div>
                  </div>
                `
              )}
            </div>`
          : html`<p class="software-empty">No software or subscriptions added.</p>`}
      </div>

      <div class="tasks-block">
        <div class="tasks-head">
          <span class="tasks-title">${icon('check-circle')} Tasks
            ${tasks.length
              ? html`<span class="chip tiny-chip">${tasks.filter((t) => t.done).length}/${tasks.length}</span>`
              : ''}
          </span>
          <button class="btn btn-ghost btn-sm" type="button" data-action="add-task" data-id="${service.id}">
            ${icon('plus')} Add
          </button>
        </div>
        ${tasks.length
          ? html`${tasks.some((t) => t.done) && tasks.some((t) => !t.done) ? taskProgress(tasks) : ''}
            <ul class="tasks-list">
              ${tasks.map(
                (task) => html`
                  <li class="task-item ${task.done ? 'is-done' : ''}">
                    <button
                      class="task-check"
                      type="button"
                      role="checkbox"
                      aria-checked="${task.done ? 'true' : 'false'}"
                      data-action="toggle-task"
                      data-id="${task.id}"
                      data-done="${task.done ? 'true' : 'false'}"
                      title="${task.done ? 'Mark as not done' : 'Mark as done'}"
                    >${task.done ? icon('check') : ''}</button>
                    <div class="task-main">
                      <span class="task-title">${task.title}</span>
                      ${task.due_date ? html`<small class="task-due">${date(task.due_date)}</small>` : ''}
                    </div>
                    <div class="task-actions">
                      <button class="icon-btn sm" type="button" data-action="edit-task" data-id="${task.id}" title="Edit task">${icon('edit')}</button>
                      <button class="icon-btn sm danger" type="button" data-action="delete-task" data-id="${task.id}" title="Remove task">${icon('trash')}</button>
                    </div>
                  </li>
                `
              )}
            </ul>`
          : html`<p class="tasks-empty">No tasks yet — add the small jobs this service needs.</p>`}
      </div>

      <!-- Internal work journal. Operator-only: never on a quote, invoice,
           PDF or email. Copy client_services.notes is the CLIENT-FACING
           field — this is deliberately a separate store. -->
      <div class="journal-block ${journalOpen ? 'is-open' : ''}">
        <button class="journal-head" type="button" data-action="toggle-journal" data-id="${service.id}" aria-expanded="${journalOpen ? 'true' : 'false'}">
          <span class="journal-chevron">${icon('chevron-right')}</span>
          <span class="journal-title">${icon('edit')} Working notes</span>
          <span class="journal-meta">
            ${journalCount
              ? html`<span class="chip tiny-chip">${journalCount} ${journalCount === 1 ? 'entry' : 'entries'}</span>
                     ${service.journal_last_at ? html`<small class="journal-last">last ${relativeTime(service.journal_last_at)}</small>` : ''}`
              : html`<small class="journal-last">none yet</small>`}
          </span>
        </button>
        <div class="journal-body" ${journalOpen ? '' : 'hidden'}>
          <p class="journal-hint">Private to you — not shown to the client, not on any quotation or PDF.</p>
          <div class="journal-compose">
            <textarea class="journal-input" data-journal-input="${service.id}" rows="2" placeholder="What happened on this service? (e.g. called vendor, client sent new logo)"></textarea>
            <button class="btn btn-secondary btn-sm" type="button" data-action="add-journal" data-id="${service.id}">${icon('plus')} Add entry</button>
          </div>
          ${journal.length
            ? html`<ul class="journal-list">
                ${journal.map(
                  (entry) => html`
                    <li class="journal-item" data-journal-id="${entry.id}">
                      <div class="journal-item-head">
                        <time class="journal-when" datetime="${entry.created_at}">${relativeTime(entry.created_at)}</time>
                        <div class="journal-item-actions">
                          <button class="icon-btn sm" type="button" data-action="edit-journal" data-id="${entry.id}" title="Edit note">${icon('edit')}</button>
                          <button class="icon-btn sm danger" type="button" data-action="delete-journal" data-id="${entry.id}" title="Delete note">${icon('trash')}</button>
                        </div>
                      </div>
                      <p class="journal-text">${entry.body}</p>
                    </li>
                  `
                )}
              </ul>`
            : html`<p class="journal-empty">No entries yet. Log what is going on as you work.</p>`}
        </div>
      </div>
    </article>
  `;
}

export default {
  async mount({ root, ctx, params }) {
    const catalog = await ctx.loadCatalog();
    const timers = new Set();
    ctx.onCleanup(() => timers.forEach((timer) => clearTimeout(timer)));

    let data = await api(`/clients/${params.id}`);
    const client = data.client;
    const previewDelivery = Boolean(
      ctx.system?.providers?.email?.simulated || ctx.system?.providers?.whatsapp?.simulated
    );

    ctx.setPageMeta({
      title: client.name,
      subtitle: client.business_name || 'Client workspace'
    });

    function clientFilters() {
      return data.services.filter((service) => service.status !== 'cancelled');
    }

    function openCount() {
      return clientFilters().filter((service) => ['open', 'in_progress'].includes(service.status)).length;
    }

    function scheduleRefresh(delay = 1500) {
      const timer = setTimeout(async () => {
        try {
          data = await api(`/clients/${params.id}`);
          paint();
        } catch {
          /* ignore */
        }
      }, delay);
      timers.add(timer);
    }

    function paint() {
      const c = data.client;
      const services = data.services;
      const totals = data.totals;
      const completed = services.filter((service) => service.status === 'completed').length;
      const cancelled = services.filter((service) => service.status === 'cancelled').length;
      const activeServices = services.filter((service) => service.status !== 'cancelled');
      const allWorkDone = activeServices.length > 0 && activeServices.every((service) => service.status === 'completed');
      const isLead = c.status === 'lead';
      const meeting = c.next_meeting_at ? dateTime(c.next_meeting_at) : null;
      const wa = waHref(c.mobile);

      root.innerHTML = html`
        <div class="page client-detail-page">
          <a class="back-link" href="#/${c.status === 'completed' ? 'history' : 'clients'}">${icon('chevron-left')} ${c.status === 'completed' ? 'Back to history' : 'Back to clients'}</a>

          <section class="card client-hero">
            <div class="client-hero-main">
              ${avatar(c.name, 'avatar avatar-lg')}
              <div class="client-hero-copy">
                <div class="client-title-row">
                  <h2>${c.name}</h2>
                  ${statusBadge(c.status)}
                  ${c.is_sample ? html`<span class="badge badge-muted">Sample</span>` : ''}
                </div>
                <p class="client-business">
                  ${c.business_name || 'Individual client'}
                  ${c.quote_number ? html` <span class="dot-sep">·</span> <span class="mono">${c.quote_number}</span>` : ''}
                </p>
                <div class="contact-items">
                  <a class="contact-item" href="tel:${c.mobile}">${icon('phone')} ${c.mobile}</a>
                  ${c.email ? html`<a class="contact-item" href="mailto:${c.email}">${icon('mail')} ${c.email}</a>` : ''}
                  ${wa ? html`<a class="contact-item whatsapp" href="${wa}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} WhatsApp</a>` : ''}
                  ${meeting ? html`<span class="contact-item">${icon('calendar')} Next meeting ${meeting}</span>` : html`<span class="contact-item muted">${icon('calendar')} No meeting scheduled</span>`}
                </div>
              </div>
            </div>
            <div class="client-hero-actions">
              ${isLead
                ? html`
                    <button class="btn btn-primary" type="button" data-action="confirm-lead">${icon('check-circle')} Confirm as client</button>
                    <button class="btn btn-outline" type="button" data-action="snooze-lead">${icon('clock')} Snooze follow-up</button>
                    <button class="btn btn-outline" type="button" data-action="archive-lead">${icon('folder')} Archive lead</button>
                  `
                : html`
                    <button class="btn btn-outline" type="button" data-action="resend">${icon('send')} Resend quote</button>
                    ${c.status === 'completed'
                      ? html`<button class="btn btn-secondary" type="button" data-action="reopen-client">${icon('refresh')} Reopen client</button>`
                      : html`<button class="btn btn-secondary" type="button" data-action="complete-client">${icon('check-circle')} Mark completed</button>`}
                  `}
              <button class="btn btn-outline" type="button" data-action="edit-client">${icon('edit')} Edit details</button>
              <button class="icon-btn danger" type="button" data-action="delete-client" title="Delete client">${icon('trash')}</button>
            </div>
          </section>

          ${isLead
            ? html`
                <div class="callout lead-callout">
                  ${icon('target')}
                  <div>
                    <strong>This is a lead in discussion.</strong>
                    <p>
                      No quotation or welcome note has been sent — the client is only contacted once you confirm.
                      ${c.next_follow_up_at
                        ? html` The team will be nudged on <strong>${dateTime(c.next_follow_up_at)}</strong>.`
                        : ''}
                      ${c.follow_up_count
                        ? html` ${c.follow_up_count} follow-up${c.follow_up_count === 1 ? '' : 's'} sent so far.`
                        : ''}
                      ${c.lead_source ? html` <span class="muted">Source: ${c.lead_source}.</span>` : ''}
                    </p>
                  </div>
                </div>
              `
            : html`
                <section class="summary-grid">
                  ${statCard({ label: 'Total quotation', value: money(totals.total), icon: 'receipt', tone: 'accent', foot: `${services.length} ${pluralize(services.length, 'service')}` })}
                  ${statCard({ label: 'Studio amount', value: money(totals.mine), icon: 'wallet', tone: 'success', foot: 'Your revenue share' })}
                  ${statCard({ label: 'Outsourced cost', value: money(totals.outsourced), icon: 'package', tone: 'info', foot: 'Vendor payouts' })}
                  ${statCard({
                    label: 'Open work',
                    value: String(totals.openCount),
                    icon: 'briefcase',
                    tone: totals.overdueCount ? 'danger' : 'purple',
                    foot: totals.overdueCount ? `${totals.overdueCount} overdue` : `${completed} completed`
                  })}
                </section>
              `}

          ${allWorkDone && c.status === 'active'
            ? html`
                <div class="callout callout-success completion-callout">
                  ${icon('check-circle')}
                  <div>
                    <strong>Every piece of work is complete${c.thank_you_sent_at ? ' — the thank-you note has been queued' : ''}.</strong>
                    <p>${c.thank_you_sent_at
                      ? 'A heartfelt thank-you note has been queued for the client on WhatsApp and email. Open Messages to preview or resend it.'
                      : 'Move the client to history and the thank-you note will be prepared for WhatsApp and email.'}</p>
                  </div>
                  <button class="btn btn-primary btn-sm" type="button" data-action="complete-client">${icon('folder')} Move to history</button>
                </div>
              `
            : ''}

          <div class="detail-grid">
            <div class="detail-main">
              <section class="card services-panel">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Work & services</h3>
                    <p class="card-subtitle">
                      ${openCount()} open · ${completed} completed${cancelled ? ` · ${cancelled} cancelled` : ''}
                    </p>
                  </div>
                  ${isLead
                    ? html`<span class="badge badge-muted">Add work after confirming</span>`
                    : c.status === 'completed'
                      ? html`<span class="badge badge-muted">Archived client</span>`
                      : html`<button class="btn btn-primary btn-sm" type="button" data-action="add-service">${icon('plus')} Add service</button>`}
                </div>
                <div class="card-body services-list">
                  ${services.length
                    ? services.map(workCard)
                    : emptyState({
                        icon: 'briefcase',
                        title: isLead ? 'No work quoted yet' : 'No services yet',
                        text: isLead
                          ? 'Confirm this lead to add the work you will deliver and generate a quotation.'
                          : 'Add the work you are doing for this client to start tracking deadlines and amounts.',
                        action: c.status === 'completed' || isLead
                          ? ''
                          : html`<button class="btn btn-primary" type="button" data-action="add-service">${icon('plus')} Add service</button>`
                      })}
                </div>
              </section>

              <section class="card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Activity timeline</h3>
                    <p class="card-subtitle">Everything that happened with this client.</p>
                  </div>
                  ${icon('activity', 'icon icon-sm muted')}
                </div>
                <div class="card-body">
                  ${data.activity.length
                    ? html`<div class="timeline">
                        ${data.activity.map(
                          (item) => html`
                            <div class="timeline-item">
                              <span class="timeline-dot">${icon(activityIcon(item.action), 'icon icon-sm')}</span>
                              <div>
                                <p>${item.message}</p>
                                <small>${dateTime(item.created_at)}</small>
                              </div>
                            </div>
                          `
                        )}
                      </div>`
                    : emptyState({ icon: 'activity', title: 'No activity yet', text: 'Updates will appear here as you work.' })}
                </div>
              </section>
            </div>

            <aside class="detail-side">
              ${isLead
                ? ''
                : html`<section class="card quote-card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Quotation</h3>
                    <p class="card-subtitle">${c.quote_number || 'Not generated yet'}</p>
                  </div>
                  <span class="badge badge-accent">${data.services.length} items</span>
                </div>
                <div class="card-body">
                  <span class="quote-label">Total quote</span>
                  <strong class="quote-amount">${money(totals.total)}</strong>
                  <div class="quote-meta">
                    <span>Issued ${date(c.quote_issued_on)}</span>
                    <span>${c.welcome_sent_at ? `Welcome sent ${relativeTime(c.welcome_sent_at)}` : 'Welcome not sent'}</span>
                  </div>
                  <div class="quote-actions">
                    <a class="btn btn-primary btn-sm" href="${c.quote_url}" target="_blank" rel="noopener noreferrer">${icon('external')} View quotation</a>
                    <a class="btn btn-outline btn-sm" href="${c.quote_url}/pdf" target="_blank" rel="noopener noreferrer" title="Download PDF">${icon('download')} PDF</a>
                    <button class="icon-btn sm" type="button" data-action="copy-quote" title="Copy quotation link">${icon('copy')}</button>
                  </div>
                  ${c.status === 'active' && data.services.length
                    ? html`<button class="btn btn-outline btn-sm quote-notify" type="button" data-action="notify-quote">
                        ${icon('send')} Notify client of updated quotation
                      </button>`
                    : ''}
                </div>
              </section>`}

              <section class="card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Messages</h3>
                    <p class="card-subtitle">Latest automated updates.</p>
                  </div>
                  <a class="btn btn-ghost btn-sm" href="#/notifications">All</a>
                </div>
                <div class="card-body">
                  ${data.notifications.length
                    ? html`<div class="message-list">
                        ${data.notifications.slice(0, 6).map(
                          (notification) => html`
                            <button class="message-row" type="button" data-action="view-notification" data-id="${notification.id}">
                              <span class="message-channel ${notification.channel}">${icon(notification.channel === 'whatsapp' ? 'whatsapp' : 'mail')}</span>
                              <span class="message-main">
                                <span class="message-title">${notification.subject || (notification.channel === 'whatsapp' ? 'WhatsApp message' : 'Email message')}</span>
                                <span class="message-sub">${notification.recipient} · ${relativeTime(notification.created_at)}</span>
                              </span>
                              ${statusBadge(notification.status)}
                            </button>
                          `
                        )}
                      </div>`
                    : emptyState({
                        icon: 'send',
                        title: 'No messages yet',
                        text: 'Use “Resend quote” to send the welcome and quotation again.'
                      })}
                </div>
              </section>

              <section class="card">
                <div class="card-head bordered">
                  <div>
                    <h3 class="card-title">Client details</h3>
                  </div>
                  ${icon('users', 'icon icon-sm muted')}
                </div>
                <div class="card-body">
                  <dl class="meta-list">
                    <div class="meta-row"><dt>Added on</dt><dd>${date(c.created_at)}</dd></div>
                    <div class="meta-row"><dt>Added by</dt><dd>${c.created_by_name || 'Admin'}</dd></div>
                    <div class="meta-row"><dt>Next meeting</dt><dd>${meeting || 'Not scheduled'}</dd></div>
                    <div class="meta-row"><dt>Address</dt><dd>${c.address || '—'}</dd></div>
                    <div class="meta-row"><dt>Quote issued</dt><dd>${date(c.quote_issued_on)}</dd></div>
                    <div class="meta-row"><dt>Thank-you note</dt><dd>${c.thank_you_sent_at ? dateTime(c.thank_you_sent_at) : 'Not sent yet'}</dd></div>
                    ${c.notes ? html`<div class="client-notes-block"><span>Notes</span><p>${c.notes}</p></div>` : ''}
                  </dl>
                </div>
              </section>
            </aside>
          </div>
        </div>
      `;
    }

    paint();

    const findService = (id) => data.services.find((service) => service.id === id);
    const findSoftware = (id) => {
      for (const service of data.services) {
        const item = (service.software || []).find((software) => software.id === id);
        if (item) return { software: item, service };
      }
      return {};
    };
    const findTask = (id) => {
      for (const service of data.services) {
        const item = (service.tasks || []).find((task) => task.id === id);
        if (item) return { task: item, service };
      }
      return {};
    };

    const findJournalEntry = (id) => {
      for (const service of data.services) {
        const item = (service.journal || []).find((entry) => entry.id === id);
        if (item) return { entry: item, service };
      }
      return {};
    };

    async function reload() {
      data = await api(`/clients/${params.id}`);
      paint();
      ctx.setPageMeta({ title: data.client.name, subtitle: data.client.business_name || 'Client workspace' });
    }

    function catalogOptions(selectedName = '', catalogValue = null) {
      return html`
        <option value="">Select from catalogue…</option>
        ${catalog.map(
          (item) => html`<option value="${item.id}" ${catalogValue === item.id ? 'selected' : ''}>${item.name}</option>`
        )}
        <option value="__custom" ${!catalogValue ? 'selected' : ''}>Custom / not in list</option>
      `;
    }

    function serviceFormHtml(service = null) {
      const isCustom = service ? !service.service_id : true;
      const selectedName = service?.service_name || '';
      return html`
        <form id="service-form" class="stack" novalidate>
          <div class="form-grid">
            <div class="field col-7">
              <label for="sf-name">Service name <span class="required-mark">*</span></label>
              <input class="input" id="sf-name" list="catalog-names" placeholder="e.g. Instagram management" value="${selectedName}">
              <datalist id="catalog-names">
                ${catalog.map((item) => html`<option value="${item.name}"></option>`)}
              </datalist>
              <p class="hint">Type any service, or pick one from your catalogue.</p>
              <p class="field-error"></p>
            </div>
            <div class="field col-5">
              <label for="sf-type">Service type</label>
              <select class="select" id="sf-type">${optionList(SERVICE_TYPES, service?.service_type || 'one-time')}</select>
            </div>
            <div class="field col-4">
              <label for="sf-due">Due date</label>
              <input class="input" id="sf-due" type="date" value="${service?.due_date || ''}">
            </div>
            <div class="field col-4">
              <label for="sf-priority">Priority</label>
              <select class="select" id="sf-priority">${optionList(PRIORITIES, service?.priority || 'normal')}</select>
            </div>
            <div class="field col-4">
              <label for="sf-status">Status</label>
              <select class="select" id="sf-status">${optionList(SERVICE_STATUSES, service?.status || 'open')}</select>
            </div>
            <div class="field col-6">
              <label for="sf-vendor">Outsourced to</label>
              <input class="input" id="sf-vendor" placeholder="Vendor / business name" value="${service?.vendor_name || ''}">
            </div>
            <div class="field col-3">
              <label for="sf-outsourced">Outsourced amount</label>
              <div class="input-affix">
                <span>₹</span>
                <input class="input" id="sf-outsourced" type="number" min="0" step="1" value="${service?.outsourced_amount ?? ''}">
              </div>
            </div>
            <div class="field col-3">
              <label for="sf-mine">My amount</label>
              <div class="input-affix">
                <span>₹</span>
                <input class="input" id="sf-mine" type="number" min="0" step="1" value="${service?.my_amount ?? ''}">
              </div>
            </div>
            <div class="field col-12">
              <label for="sf-notes">Notes</label>
              <textarea class="textarea" id="sf-notes" rows="2" placeholder="Deliverables, brief or links…">${service?.notes || ''}</textarea>
            </div>
          </div>
        </form>
      `;
    }

    // NOTE: the modal is mounted into #modal-root, NOT inside `page`, so every
    // lookup here must be scoped to the modal element passed in. Using
    // page.querySelector() returned null and threw before the API call ran,
    // which left the form open and saved nothing.
    function collectServiceForm(scope, { service = null } = {}) {
      const name = scope.querySelector('#sf-name');
      const nameValue = name.value.trim();
      if (!nameValue) {
        name.closest('.field').classList.add('has-error');
        name.closest('.field').querySelector('.field-error').textContent = 'Please name the service.';
        name.focus();
        return null;
      }
      const matched = catalog.find((item) => item.name.toLowerCase() === nameValue.toLowerCase());
      return {
        service_id: matched?.id ?? null,
        service_name: nameValue,
        service_type: scope.querySelector('#sf-type').value,
        priority: scope.querySelector('#sf-priority').value,
        status: scope.querySelector('#sf-status').value,
        due_date: scope.querySelector('#sf-due').value || null,
        vendor_name: scope.querySelector('#sf-vendor').value.trim() || null,
        outsourced_amount: Number(scope.querySelector('#sf-outsourced').value) || 0,
        my_amount: Number(scope.querySelector('#sf-mine').value) || 0,
        notes: scope.querySelector('#sf-notes').value.trim() || null
      };
    }

    function openServiceModal({ service = null } = {}) {
      const isEdit = Boolean(service);
      const modal = openModal({
        title: isEdit ? 'Edit work' : 'Add a service',
        subtitle: isEdit ? service.service_name : 'Add a new work item to this client',
        size: 'lg',
        body: serviceFormHtml(service),
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>${isEdit ? 'Save changes' : 'Add service'}</button>
        `
      });
      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());
      modal.element.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const payload = collectServiceForm(modal.element, { service });
        if (!payload) return;
        button.disabled = true;
        try {
          if (isEdit) {
            await api(`/services/${service.id}`, { method: 'PATCH', body: payload });
            toast('Work item updated.', 'success');
          } else {
            await api(`/clients/${params.id}/services`, { method: 'POST', body: payload });
            toast('Service added.', 'success');
          }
          modal.close();
          await reload();
          if (isEdit && payload.status === 'completed' && service?.status !== 'completed') scheduleRefresh(1400);
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    function softwareFormHtml(item = null) {
      return html`
        <form id="software-form" class="form-grid" novalidate>
          <div class="field col-7">
            <label for="sw-name">Software / tool <span class="required-mark">*</span></label>
            <input class="input" id="sw-name" placeholder="e.g. Canva Pro, Adobe CC, Hootsuite" value="${item?.software_name || ''}">
            <p class="field-error"></p>
          </div>
          <div class="field col-5">
            <label for="sw-vendor">Vendor</label>
            <input class="input" id="sw-vendor" placeholder="Who do you pay?" value="${item?.vendor_name || ''}">
          </div>
          <div class="field col-4">
            <label for="sw-mode">How is it billed?</label>
            <select class="select" id="sw-mode">${optionList(BILLING_MODES, item?.billing_mode || 'subscription')}</select>
          </div>
          <div class="field col-4" data-sw-sub-field>
            <label for="sw-amount">Subscription amount</label>
            <div class="input-affix">
              <span>₹</span>
              <input class="input" id="sw-amount" type="number" min="0" step="1" value="${item?.subscription_amount ?? ''}">
            </div>
          </div>
          <div class="field col-4" data-sw-cycle-field>
            <label for="sw-cycle">Billing cycle</label>
            <select class="select" id="sw-cycle">${optionList(BILLING_CYCLES, item?.billing_cycle || 'monthly')}</select>
          </div>
          <div class="field col-12">
            <label for="sw-notes">Notes</label>
            <input class="input" id="sw-notes" placeholder="Plan details, seats, renewal notes…" value="${item?.notes || ''}">
          </div>
          <p class="field-hint col-12" data-sw-usage-hint hidden>
            Pay-as-you-go: record each purchase from the <strong>Usage</strong> button on the software line after saving.
          </p>
        </form>
      `;
    }

    function openSoftwareModal({ serviceId, software = null }) {
      const modal = openModal({
        title: software ? 'Edit software' : 'Add software',
        subtitle: software ? software.software_name : 'Track the tools this work needs',
        body: softwareFormHtml(software),
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>${software ? 'Save changes' : 'Add software'}</button>
        `
      });
      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());

      // Hide the recurring-cost fields for a pure pay-as-you-go tool, and say
      // where purchases get recorded instead.
      const syncModeFields = () => {
        const mode = modal.element.querySelector('#sw-mode').value;
        const usageOnly = mode === 'usage';
        modal.element.querySelector('[data-sw-sub-field]').hidden = usageOnly;
        modal.element.querySelector('[data-sw-cycle-field]').hidden = usageOnly;
        modal.element.querySelector('[data-sw-usage-hint]').hidden = mode === 'subscription';
      };
      modal.element.querySelector('#sw-mode')?.addEventListener('change', syncModeFields);
      syncModeFields();

      modal.element.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const nameInput = modal.element.querySelector('#sw-name');
        const name = nameInput.value.trim();
        if (!name) {
          nameInput.closest('.field').classList.add('has-error');
          nameInput.closest('.field').querySelector('.field-error').textContent = 'Please name the software.';
          nameInput.focus();
          return;
        }
        const billingMode = modal.element.querySelector('#sw-mode').value;
        const payload = {
          software_name: name,
          vendor_name: modal.element.querySelector('#sw-vendor').value.trim() || null,
          // A usage-only tool carries no recurring charge; force 0 rather than
          // persisting a hidden stale amount.
          subscription_amount: billingMode === 'usage' ? 0 : (Number(modal.element.querySelector('#sw-amount').value) || 0),
          billing_cycle: modal.element.querySelector('#sw-cycle').value,
          billing_mode: billingMode,
          notes: modal.element.querySelector('#sw-notes').value.trim() || null
        };
        button.disabled = true;
        try {
          if (software) {
            await api(`/software/${software.id}`, { method: 'PATCH', body: payload });
            toast('Software updated.', 'success');
          } else {
            await api(`/services/${serviceId}/software`, { method: 'POST', body: payload });
            toast('Software added.', 'success');
          }
          modal.close();
          await reload();
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    function openTaskModal({ serviceId, task = null }) {
      const modal = openModal({
        title: task ? 'Edit task' : 'Add task',
        subtitle: task ? task.title : 'A small, concrete job inside this work item',
        body: html`
          <form class="form-grid" id="task-form" novalidate>
            <div class="field col-12">
              <label for="tk-title">Task <span class="required-mark">*</span></label>
              <input
                class="input"
                id="tk-title"
                maxlength="200"
                placeholder="e.g. Write meta titles, collect logo, submit sitemap"
                value="${task?.title || ''}"
                autocomplete="off"
              >
              <p class="field-hint">Keep it small enough to finish in one sitting.</p>
              <div class="field-error" role="alert"></div>
            </div>
            <div class="field col-6">
              <label for="tk-due">Due date</label>
              <input class="input" id="tk-due" type="date" value="${task?.due_date || ''}">
            </div>
            ${task
              ? html`<div class="field col-6">
                  <label for="tk-done">Status</label>
                  <select class="input" id="tk-done">
                    <option value="false" ${!task.done ? 'selected' : ''}>Not done</option>
                    <option value="true" ${task.done ? 'selected' : ''}>Done</option>
                  </select>
                </div>`
              : ''}
          </form>
        `,
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>${task ? 'Save changes' : 'Add task'}</button>
        `
      });

      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());

      const saveButton = modal.element.querySelector('[data-save]');

      const submit = async () => {
        const titleInput = modal.element.querySelector('#tk-title');
        const title = titleInput.value.trim();
        if (!title) {
          const field = titleInput.closest('.field');
          field.classList.add('has-error');
          field.querySelector('.field-error').textContent = 'Please describe the task.';
          titleInput.focus();
          return;
        }
        const payload = {
          title,
          due_date: modal.element.querySelector('#tk-due').value || null
        };
        if (task) payload.done = modal.element.querySelector('#tk-done').value === 'true';

        button.disabled = true;
        try {
          if (task) {
            await api(`/tasks/${task.id}`, { method: 'PATCH', body: payload });
            toast('Task updated.', 'success');
          } else {
            await api('/tasks', { method: 'POST', body: { ...payload, client_service_id: serviceId } });
            toast('Task added.', 'success');
          }
          modal.close();
          await reload();
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      };

      const button = modal.element.querySelector('[data-save]');
      button?.addEventListener('click', submit);
      modal.element.querySelector('#tk-title')?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          submit();
        }
      });
      modal.element.querySelector('#tk-title')?.focus();
    }

    /**
     * Usage purchases for one software line — INTERNAL COST TRACKING ONLY.
     * Nothing here is ever rendered on the client quotation, PDF or email;
     * the structural guarantee is that server/lib/quote-data.js has no
     * reference to software_purchases.
     */
    async function openPurchasesModal({ softwareId, softwareName }) {
      const item = data.services
        .flatMap((service) => service.software || [])
        .find((sw) => sw.id === softwareId);

      const modal = openModal({
        title: 'Usage purchases',
        subtitle: softwareName || item?.software_name || 'Pay-as-you-go spend',
        size: 'lg',
        body: html`
          <div class="purchases-hero" data-purchases-hero>
            <div>
              <span class="purchases-hero-label">Recorded spend</span>
              <strong class="purchases-hero-total" data-purchases-total>${money(item?.purchase_total || 0)}</strong>
            </div>
            <p class="purchases-hero-note">Internal cost tracking only — never shown to the client.</p>
          </div>
          <div class="purchases-list" data-purchases-list>
            <p class="muted small">Loading purchases…</p>
          </div>
          <form class="purchases-form" id="purchase-form" novalidate>
            <div class="field">
              <label for="pu-desc">What did you buy? <span class="required-mark">*</span></label>
              <input class="input" id="pu-desc" maxlength="160" placeholder="e.g. 10k API credits" autocomplete="off">
              <div class="field-error" role="alert"></div>
            </div>
            <div class="field">
              <label for="pu-amount">Amount</label>
              <div class="input-affix">
                <span>₹</span>
                <input class="input" id="pu-amount" type="number" min="0" step="0.01" placeholder="0.00">
              </div>
              <div class="field-error" role="alert"></div>
            </div>
            <div class="field">
              <label for="pu-date">Date</label>
              <input class="input" id="pu-date" type="date" value="${new Date().toISOString().slice(0, 10)}">
            </div>
            <div class="field">
              <label for="pu-notes">Notes</label>
              <input class="input" id="pu-notes" maxlength="500" placeholder="Optional reference, invoice no.…">
            </div>
            <div class="purchases-form-actions">
              <button class="btn btn-primary btn-sm" type="button" data-add-purchase>Add purchase</button>
            </div>
          </form>
        `,
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Done</button>
        `
      });

      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());

      const listEl = modal.element.querySelector('[data-purchases-list]');
      const totalEl = modal.element.querySelector('[data-purchases-total]');
      const addButton = modal.element.querySelector('[data-add-purchase]');

      const paintList = (purchases, total) => {
        totalEl.textContent = money(total || 0);
        if (!purchases.length) {
          listEl.innerHTML = html`<p class="purchases-empty">No purchases recorded yet. Add your first one below.</p>`.toString();
          return;
        }
        listEl.innerHTML = html`
          <ul class="purchases-rows">
            ${purchases.map((p) => html`
              <li class="purchase-row" data-purchase-id="${p.id}">
                <div class="purchase-row-main">
                  <strong>${p.description}</strong>
                  <small>${p.purchased_at || ''}${p.notes ? ` · ${p.notes}` : ''}</small>
                </div>
                <span class="purchase-amount">${money(p.amount)}</span>
                <button class="icon-btn sm danger" type="button" data-delete-purchase data-id="${p.id}" title="Delete purchase">${icon('trash')}</button>
              </li>
            `)}
          </ul>
        `.toString();
      };

      const load = async () => {
        try {
          const result = await api(`/purchases/by-software/${softwareId}`);
          paintList(result.purchases || [], result.total);
        } catch (error) {
          listEl.innerHTML = html`<p class="callout callout-danger">${error.message}</p>`.toString();
        }
      };

      const refreshTotals = async () => {
        // The software row's summary + Usage chip come from the server payload,
        // so re-read the client after a change rather than patching in place.
        await reload();
      };

      addButton?.addEventListener('click', async () => {
        const descInput = modal.element.querySelector('#pu-desc');
        const amountInput = modal.element.querySelector('#pu-amount');
        const description = descInput.value.trim();
        if (!description) {
          const field = descInput.closest('.field');
          field.classList.add('has-error');
          field.querySelector('.field-error').textContent = 'Describe the purchase.';
          descInput.focus();
          return;
        }
        addButton.disabled = true;
        try {
          await api('/purchases', {
            method: 'POST',
            body: {
              software_id: softwareId,
              description,
              amount: Number(amountInput.value) || 0,
              purchased_at: modal.element.querySelector('#pu-date').value || null,
              notes: modal.element.querySelector('#pu-notes').value.trim() || null
            }
          });
          descInput.value = '';
          amountInput.value = '';
          modal.element.querySelector('#pu-notes').value = '';
          descInput.closest('.field')?.classList.remove('has-error');
          await load();
          await refreshTotals();
          toast('Purchase recorded.', 'success');
        } catch (error) {
          toast(error.message, 'error');
        } finally {
          addButton.disabled = false;
        }
      });

      // Delegated on the modal element: rows are re-painted after every add.
      modal.element.addEventListener('click', async (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const del = target.closest('[data-delete-purchase]');
        if (!del) return;
        const confirmed = await confirmDialog({
          title: 'Delete purchase?',
          message: 'This removes the purchase from your internal cost tracking. It is not visible to the client.',
          confirmText: 'Delete',
          tone: 'danger'
        });
        if (!confirmed) return;
        try {
          await api(`/purchases/${del.dataset.id}`, { method: 'DELETE' });
          await load();
          await refreshTotals();
          toast('Purchase deleted.', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      modal.element.querySelector('#pu-desc')?.focus();
      await load();
    }

    function openClientModal() {
      const c = data.client;
      const modal = openModal({
        title: 'Edit client details',
        subtitle: `Update ${c.name}'s record`,
        size: 'lg',
        body: html`
          <form id="edit-client-form" class="form-grid" novalidate>
            <div class="field col-6">
              <label for="ec-name">Client name <span class="required-mark">*</span></label>
              <input class="input" id="ec-name" value="${c.name}">
              <p class="field-error"></p>
            </div>
            <div class="field col-6">
              <label for="ec-business">Business name</label>
              <input class="input" id="ec-business" value="${c.business_name || ''}">
            </div>
            <div class="field col-6">
              <label for="ec-mobile">Mobile / WhatsApp <span class="required-mark">*</span></label>
              <input class="input" id="ec-mobile" type="tel" value="${c.mobile}">
              <p class="field-error"></p>
            </div>
            <div class="field col-6">
              <label for="ec-email">Email</label>
              <input class="input" id="ec-email" type="email" value="${c.email || ''}">
              <p class="field-error"></p>
            </div>
            <div class="field col-6">
              <label for="ec-meeting">Next meeting</label>
              <input class="input" id="ec-meeting" type="datetime-local" value="${toDatetimeLocal(c.next_meeting_at)}">
            </div>
            <div class="field col-6">
              <label for="ec-address">Address</label>
              <input class="input" id="ec-address" value="${c.address || ''}">
            </div>
            <div class="field col-12">
              <label for="ec-notes">Notes</label>
              <textarea class="textarea" id="ec-notes" rows="3">${c.notes || ''}</textarea>
            </div>
          </form>
        `,
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>Save details</button>
        `
      });
      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());
      modal.element.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const meetingValue = modal.element.querySelector('#ec-meeting').value;
        const name = modal.element.querySelector('#ec-name').value.trim();
        const mobile = modal.element.querySelector('#ec-mobile').value.trim();
        const email = modal.element.querySelector('#ec-email').value.trim();
        if (name.length < 2) {
          toast('Please enter the client name.', 'error');
          return;
        }
        if (mobile.replace(/\D/g, '').length < 6) {
          toast('Please enter a valid mobile number.', 'error');
          return;
        }
        const payload = {
          name,
          business_name: modal.element.querySelector('#ec-business').value.trim(),
          mobile,
          email: email || null,
          address: modal.element.querySelector('#ec-address').value.trim() || null,
          notes: modal.element.querySelector('#ec-notes').value.trim() || null,
          next_meeting_at: meetingValue ? new Date(meetingValue).toISOString() : null
        };
        button.disabled = true;
        try {
          await api(`/clients/${params.id}`, { method: 'PATCH', body: payload });
          toast('Client details updated.', 'success');
          modal.close();
          await reload();
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    function confirmLeadModal() {
      const c = data.client;
      const modal = openModal({
        title: 'Confirm as client',
        subtitle: `${c.name} · add the work to quote`,
        size: 'lg',
        body: html`
          <div class="callout callout-success" style="margin-bottom:16px">
            ${icon('check-circle')}
            <div>
              <strong>Confirming turns this lead into a client.</strong>
              <p>Add at least one priced service — the welcome note and quotation are sent to the client as soon as you confirm.</p>
            </div>
          </div>
          ${serviceFormHtml()}
        `,
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>${icon('check-circle')} Confirm & send welcome</button>
        `
      });
      const root = modal.element;
      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());
      modal.element.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        const service = collectServiceForm(root);
        if (!service) return;
        if (!service.my_amount && !service.outsourced_amount) {
          toast('Enter a priced amount for this service.', 'error');
          return;
        }
        button.disabled = true;
        try {
          const result = await api(`/clients/${params.id}/confirm`, { method: 'POST', body: { services: [service] } });
          toast(result.message || 'Lead confirmed.', 'success', 5200);
          modal.close();
          await reload();
          scheduleRefresh(1600);
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    function snoozeLeadModal() {
      const c = data.client;
      const current = c.next_follow_up_at ? dateTime(c.next_follow_up_at) : null;
      const modal = openModal({
        title: 'Snooze follow-up',
        subtitle: `Next nudge currently ${current || 'not set'}`,
        body: html`
          <form id="snooze-form" class="stack">
            <div class="field">
              <label for="sn-days">Remind the team again in</label>
              <select class="select" id="sn-days">
                <option value="3">3 days (default)</option>
                <option value="7">1 week</option>
                <option value="14">2 weeks</option>
                <option value="30">1 month</option>
              </select>
            </div>
          </form>
        `,
        footer: html`
          <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="button" data-save>${icon('clock')} Snooze</button>
        `
      });
      modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());
      modal.element.querySelector('[data-save]')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const days = Number(modal.element.querySelector('#sn-days').value) || 3;
          const result = await api(`/clients/${params.id}/snooze`, { method: 'POST', body: { days } });
          toast(result.message || 'Follow-up snoozed.', 'success');
          modal.close();
          await reload();
        } catch (error) {
          toast(error.message, 'error');
          button.disabled = false;
        }
      });
    }

    // Bind to `root` (the persistent view container that app.js reuses across
    // routes), NOT to `.client-detail-page`. reload() → paint() replaces
    // root.innerHTML, which destroys the old page node and every listener on
    // it; a listener bound there stopped working after the first save, so the
    // next "Add software" / "Add task" click opened nothing until a full page
    // reload re-mounted the view.
    const onPageClick = async (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const actionBtn = target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.dataset.action;
      const id = actionBtn.dataset.id;

      try {
        switch (action) {
          case 'confirm-lead':
            confirmLeadModal();
            break;
          case 'snooze-lead':
            snoozeLeadModal();
            break;
          case 'archive-lead': {
            const confirmed = await confirmDialog({
              title: 'Archive this lead?',
              message: `Archive ${data.client.name} and stop all follow-up reminders?`,
              detail: 'The lead stays in the CRM under archived clients. You can reopen them later if talks resume.',
              confirmText: 'Archive lead',
              tone: 'danger',
              icon: 'folder'
            });
            if (!confirmed) break;
            const result = await api(`/clients/${params.id}/archive`, { method: 'POST' });
            toast(result.message || 'Lead archived.', 'success');
            window.location.hash = '#/clients';
            break;
          }
          case 'notify-quote': {
            const total = money(data.totals.total);
            const count = data.services.filter((s) => s.status !== 'cancelled').length;
            const channels = [data.client.email ? 'email' : null, data.client.mobile ? 'WhatsApp' : null]
              .filter(Boolean)
              .join(' and ');
            const confirmed = await confirmDialog({
              title: 'Send the updated quotation?',
              message: `Email ${channels} to ${data.client.name} showing the current scope — ${count} service${count === 1 ? '' : 's'}, total ${total}?`,
              detail: 'This uses the same quotation link they already have, so old links keep working. Adding a service does not notify anyone on its own — this is that notification.',
              confirmText: 'Send update',
              tone: 'primary',
              icon: 'send'
            });
            if (!confirmed) break;
            const result = await api(`/clients/${params.id}/notify-quote`, { method: 'POST' });
            toast(result.message || 'Updated quotation sent.', 'success', 5200);
            await reload();
            scheduleRefresh(1600);
            break;
          }
          case 'copy-quote': {
            const ok = await copyText(data.client.quote_url);
            toast(ok ? 'Quotation link copied.' : 'Could not copy the link.', ok ? 'success' : 'error');
            break;
          }
          case 'view-notification': {
            const notification = data.notifications.find((item) => item.id === id);
            if (notification) showNotificationPreview(notification, { onChanged: reload });
            break;
          }
          case 'resend': {
            const confirmed = await confirmDialog({
              title: 'Resend welcome & quotation?',
              message: `Send the welcome message and quotation to ${data.client.name} again on WhatsApp and email?`,
              confirmText: 'Resend messages',
              tone: 'primary',
              icon: 'send'
            });
            if (!confirmed) break;
            const result = await api(`/clients/${params.id}/send-welcome`, { method: 'POST' });
            toast(result.message || 'Welcome message queued.', 'success');
            await reload();
            scheduleRefresh(1600);
            break;
          }
          case 'edit-client':
            openClientModal();
            break;
          case 'complete-client': {
            const confirmed = await confirmDialog({
              title: 'Move client to history?',
              message: `Mark ${data.client.name} as completed and move them to History?`,
              detail: 'Any open work items will also be marked completed. Completion messages are sent per service only when you complete the work item individually.',
              confirmText: 'Mark client completed',
              tone: 'primary',
              icon: 'check-circle'
            });
            if (!confirmed) break;
            await api(`/clients/${params.id}/complete`, { method: 'POST' });
            toast('Client moved to completed history.', 'success');
            await reload();
            break;
          }
          case 'reopen-client': {
            const confirmed = await confirmDialog({
              title: 'Reopen client?',
              message: `Bring ${data.client.name} back to active clients?`,
              confirmText: 'Reopen',
              tone: 'primary',
              icon: 'refresh'
            });
            if (!confirmed) break;
            await api(`/clients/${params.id}/reopen`, { method: 'POST' });
            toast('Client is active again.', 'success');
            await reload();
            break;
          }
          case 'delete-client': {
            const confirmed = await confirmDialog({
              title: 'Delete this client?',
              message: `Permanently delete ${data.client.name}, all work items, messages and history?`,
              detail: 'This cannot be undone. Consider marking the client completed instead to keep their history.',
              confirmText: 'Delete permanently',
              tone: 'danger'
            });
            if (!confirmed) break;
            await api(`/clients/${params.id}`, { method: 'DELETE' });
            toast('Client deleted.', 'success');
            window.location.hash = '#/clients';
            break;
          }
          case 'add-service':
            openServiceModal();
            break;
          case 'edit-service': {
            const service = findService(id);
            if (service) openServiceModal({ service });
            break;
          }
          case 'complete-service': {
            const service = findService(id);
            if (!service) break;
            const confirmed = await confirmDialog({
              title: 'Mark work complete?',
              message: `Mark “${service.service_name}” as completed?`,
              detail: previewDelivery
                ? 'A completion message will be prepared for WhatsApp and email. Open Notification centre and tap the send link to deliver it.'
                : 'The client will automatically receive a completion message on WhatsApp and email.',
              confirmText: 'Complete & notify client',
              tone: 'primary',
              icon: 'check-circle'
            });
            if (!confirmed) break;
            const result = await api(`/services/${id}/complete`, { method: 'POST' });
            toast(result.message || 'Work marked complete.', 'success', 5200);
            await reload();
            scheduleRefresh(1400);
            break;
          }
          case 'reopen-service': {
            const service = findService(id);
            if (!service) break;
            const confirmed = await confirmDialog({
              title: 'Reopen this work?',
              message: `Set “${service.service_name}” back to in progress?`,
              confirmText: 'Reopen work',
              tone: 'primary',
              icon: 'refresh'
            });
            if (!confirmed) break;
            await api(`/services/${id}/reopen`, { method: 'POST' });
            toast('Work reopened.', 'success');
            await reload();
            break;
          }
          case 'delete-service': {
            const service = findService(id);
            if (!service) break;
            const confirmed = await confirmDialog({
              title: 'Delete work item?',
              message: `Remove “${service.service_name}” and its software entries from this client?`,
              confirmText: 'Delete work',
              tone: 'danger'
            });
            if (!confirmed) break;
            await api(`/services/${id}`, { method: 'DELETE' });
            toast('Work item removed.', 'success');
            await reload();
            break;
          }
          case 'add-software': {
            openSoftwareModal({ serviceId: id });
            break;
          }
          case 'software-purchases': {
            // Only usage/both software renders this button, but guard anyway so
            // a stale tab cannot open a ledger on a subscription-only line.
            const { software } = findSoftware(id);
            if (!software) break;
            await openPurchasesModal({ softwareId: id, softwareName: software.software_name });
            break;
          }
          case 'edit-software': {
            const { software } = findSoftware(id);
            if (software) openSoftwareModal({ serviceId: null, software });
            break;
          }
          case 'delete-software': {
            const { software } = findSoftware(id);
            if (!software) break;
            const confirmed = await confirmDialog({
              title: 'Remove software?',
              message: `Remove ${software.software_name} from this work item?`,
              confirmText: 'Remove',
              tone: 'danger'
            });
            if (!confirmed) break;
            await api(`/software/${id}`, { method: 'DELETE' });
            toast('Software removed.', 'success');
            await reload();
            break;
          }
          case 'add-task': {
            openTaskModal({ serviceId: id });
            break;
          }
          case 'edit-task': {
            const { task } = findTask(id);
            if (task) openTaskModal({ serviceId: null, task });
            break;
          }
          case 'toggle-task': {
            const { task } = findTask(id);
            if (!task) break;
            const nextDone = !task.done;
            // Optimistic: the tick must feel instant on a checklist. reload()
            // reconciles from the server right after.
            await api(`/tasks/${id}`, { method: 'PATCH', body: { done: nextDone } });
            toast(nextDone ? 'Task done.' : 'Task reopened.', 'success');
            await reload();
            break;
          }
          case 'delete-task': {
            const { task } = findTask(id);
            if (!task) break;
            const confirmed = await confirmDialog({
              title: 'Remove task?',
              message: `Remove "${task.title}" from this work item?`,
              confirmText: 'Remove',
              tone: 'danger'
            });
            if (!confirmed) break;
            await api(`/tasks/${id}`, { method: 'DELETE' });
            toast('Task removed.', 'success');
            await reload();
            break;
          }
          case 'toggle-journal': {
            // Pure view state — no server call. Remembered per service.
            const block = actionBtn.closest('.journal-block');
            const body = block?.querySelector('.journal-body');
            if (!block || !body) break;
            const willOpen = body.hasAttribute('hidden');
            if (willOpen) {
              body.removeAttribute('hidden');
              block.classList.add('is-open');
            } else {
              body.setAttribute('hidden', '');
              block.classList.remove('is-open');
            }
            actionBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            setJournalExpanded(id, willOpen);
            if (willOpen) block.querySelector('.journal-input')?.focus();
            break;
          }
          case 'add-journal': {
            const input = document.querySelector(`[data-journal-input="${id}"]`);
            const body = input?.value.trim() || '';
            if (!body) {
              input?.focus();
              toast('Write something before saving.', 'error');
              break;
            }
            actionBtn.disabled = true;
            try {
              await api('/journal', { method: 'POST', body: { client_service_id: id, body } });
              toast('Note saved.', 'success');
              await reload();
            } finally {
              actionBtn.disabled = false;
            }
            break;
          }
          case 'edit-journal': {
            const { entry } = findJournalEntry(id);
            if (!entry) break;
            const modal = openModal({
              title: 'Edit working note',
              subtitle: 'Private to you — never shown to the client',
              body: html`
                <div class="field">
                  <label for="jn-body">Note</label>
                  <textarea id="jn-body" rows="4">${entry.body}</textarea>
                </div>
              `,
              footer: html`
                <button class="btn btn-outline" type="button" data-cancel>Cancel</button>
                <button class="btn btn-primary" type="button" data-save>Save note</button>
              `
            });

            const saveButton = modal.element.querySelector('[data-save]');
            const submit = async () => {
              const field = modal.element.querySelector('#jn-body');
              const next = field.value.trim();
              if (!next) {
                const wrap = field.closest('.field');
                wrap?.classList.add('has-error');
                field.focus();
                toast('Write something before saving.', 'error');
                return;
              }
              saveButton.disabled = true;
              try {
                await api(`/journal/${id}`, { method: 'PATCH', body: { body: next } });
                toast('Note updated.', 'success');
                modal.close();
                await reload();
              } catch (error) {
                toast(error.message, 'error');
                saveButton.disabled = false;
              }
            };

            saveButton?.addEventListener('click', submit);
            modal.element.querySelector('[data-cancel]')?.addEventListener('click', () => modal.close());
            modal.element.querySelector('#jn-body')?.focus();
            break;
          }
          case 'delete-journal': {
            const { entry } = findJournalEntry(id);
            if (!entry) break;
            const confirmed = await confirmDialog({
              title: 'Delete this note?',
              message: 'This working note will be removed permanently.',
              confirmText: 'Delete note',
              tone: 'danger'
            });
            if (!confirmed) break;
            await api(`/journal/${id}`, { method: 'DELETE' });
            toast('Note removed.', 'success');
            await reload();
            break;
          }
          default:
            // Never fail silently. A click on a [data-action] that no case handles
            // means the markup and the switch have drifted apart — the old symptom
            // of exactly that was a button that simply did nothing.
            console.warn('Unhandled data-action:', action);
            toast('That action is not wired up in this build yet.', 'error');
            break;
        }
      } catch (error) {
        toast(error.message || 'That action could not be completed.', 'error');
      }
    };

    // Attach to `root`, NOT to `.client-detail-page`. reload() calls paint(),
    // which replaces root.innerHTML and destroys the old page node together with
    // every listener on it. Binding to the page node went dead after the first
    // save, so the next "Add software" / "Add task" click opened nothing until a
    // full page reload re-mounted the view. `root` is created by app.js and
    // survives re-renders.
    root.addEventListener('click', onPageClick);
    // app.js keeps `root` across routes, so drop the listener when this view
    // unmounts or every client visit would stack another one.
    ctx.onCleanup(() => root.removeEventListener('click', onPageClick));
  }
};
