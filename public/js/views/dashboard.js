import { api } from '../api.js';
import {
  html,
  icon,
  money,
  moneyCompact,
  number,
  date,
  dateTime,
  relativeTime,
  statusBadge,
  priorityBadge,
  statCard,
  emptyState,
  avatar,
  truncate
} from '../ui.js';

const urgencyCopy = (count) => {
  if (!count || count < 1) return 'Everything is under control.';
  return `${number(count)} ${count === 1 ? 'thing needs' : 'things need'} your attention.`;
};

/* Client-group open state, remembered per client. A group with no stored
   preference falls back to the server's default_open (true when it holds
   overdue or due-today work), so urgent work is never hidden behind a click. */
const GROUP_STATE_KEY = 'eneru.dashboard.groups';

function readGroupState() {
  try {
    const raw = localStorage.getItem(GROUP_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function groupExpanded(clientId, defaultOpen) {
  const map = readGroupState();
  if (Object.prototype.hasOwnProperty.call(map, clientId)) return Boolean(map[clientId]);
  return Boolean(defaultOpen);
}

function setGroupExpanded(clientId, open) {
  try {
    const map = readGroupState();
    map[clientId] = open;
    localStorage.setItem(GROUP_STATE_KEY, JSON.stringify(map));
  } catch {
    /* private mode — toggling still works for this view */
  }
}

function greeting(name) {
  const hour = new Date().getHours();
  const first = String(name || 'there').split(' ')[0];
  if (hour < 12) return `Good morning, ${first}`;
  if (hour < 17) return `Good afternoon, ${first}`;
  return `Good evening, ${first}`;
}

/* One service line inside an expanded client group. */
function serviceRow(item) {
  const due = { label: item.due_label, tone: item.due_tone };
  return html`
    <a class="group-service" href="#/clients/${item.client_id}" data-bucket="${item.bucket}">
      <span class="group-service-stripe bucket-${item.bucket}"></span>
      <span class="group-service-name">${item.short_name || item.service_name}</span>
      <span class="group-service-tags">
        ${priorityBadge(item.priority)}
        ${statusBadge(item.status)}
      </span>
      <span class="group-service-due">
        <span class="badge badge-${due.tone}">${due.label}</span>
        <small>${item.service_type_label}</small>
      </span>
      <span class="group-service-value tabular">${money(item.total_amount)}</span>
    </a>
  `;
}

/* A client group: header row + collapsible service list. */
function clientGroupRow(group) {
  const open = groupExpanded(group.client_id, group.default_open);
  const headline = group.business_name || group.client_name;
  const totalOverdue = group.overdue_count || 0;
  return html`
    <div class="client-group ${open ? 'is-open' : ''}" data-client-group="${group.client_id}">
      <div class="group-head">
        <button
          class="group-toggle"
          type="button"
          data-action="toggle-client-group"
          data-id="${group.client_id}"
          aria-expanded="${open ? 'true' : 'false'}"
        >
          <span class="group-chevron">${icon('chevron-right')}</span>
          <span class="group-main">
            <span class="group-title">${headline}</span>
            ${group.business_name && group.client_name
              ? html`<span class="group-client">${group.client_name}</span>`
              : ''}
          </span>
          <span class="group-tags">
            ${totalOverdue
              ? html`<span class="badge badge-danger">${totalOverdue} overdue</span>`
              : ''}
            ${group.due_today_count
              ? html`<span class="badge badge-warning">${group.due_today_count} due today</span>`
              : ''}
            <span class="chip tiny-chip">${group.service_count} ${group.service_count === 1 ? 'service' : 'services'}</span>
          </span>
          <span class="group-next">
            <span class="badge badge-${group.next_due_tone}">${group.next_due_label}</span>
          </span>
          <span class="group-value tabular">${money(group.total_amount)}</span>
        </button>
        <a class="group-open-client" href="#/clients/${group.client_id}" title="Open client" aria-label="Open client">${icon('arrow-up-right')}</a>
      </div>
      <div class="group-services" ${open ? '' : 'hidden'}>
        ${group.services.map(serviceRow)}
      </div>
    </div>
  `;
}

function outsourcedRow(item) {
  return html`
    <a class="outsourced-row" href="#/clients/${item.client_id}">
      <span class="vendor-avatar">${icon('package')}</span>
      <span class="outsourced-main">
        <span class="outsourced-title">${item.service_name}</span>
        <span class="outsourced-sub">${item.vendor_name} · ${item.client_name}</span>
      </span>
      <span class="badge ${item.due_tone === 'danger' ? 'badge-danger' : 'badge-warning'}">${item.vendor_due_label}</span>
      <span class="outsourced-amount tabular">${money(item.outsourced_amount)}</span>
    </a>
  `;
}

function meetingRow(meeting) {
  const when = new Date(meeting.next_meeting_at);
  const day = new Intl.DateTimeFormat('en-IN', { day: '2-digit' }).format(when);
  const month = new Intl.DateTimeFormat('en-IN', { month: 'short' }).format(when);
  const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).format(when);
  return html`
    <a class="meeting-row" href="#/clients/${meeting.id}">
      <span class="meeting-date"><strong>${day}</strong><small>${month}</small></span>
      <span class="meeting-main">
        <span class="meeting-name">${meeting.name}</span>
        <span class="meeting-sub">${meeting.business_name || 'Client'} · ${time}</span>
      </span>
      ${icon('chevron-right')}
    </a>
  `;
}

const ACTIVITY_ICONS = [
  [/completed/i, 'check-circle'],
  [/welcome|quote|notification/i, 'send'],
  [/meeting/i, 'calendar'],
  [/software/i, 'package'],
  [/created|added/i, 'users'],
  [/deleted|removed/i, 'trash'],
  [/settings|catalog/i, 'settings'],
  [/login|password/i, 'shield']
];

function activityIcon(action) {
  for (const [pattern, iconName] of ACTIVITY_ICONS) {
    if (pattern.test(action || '')) return iconName;
  }
  return 'activity';
}

export default {
  async mount({ root, ctx }) {
    const data = await api('/dashboard');
    const stats = data.stats || {};
    const priorities = data.priorities || [];
    const groups = data.client_groups || [];
    const business = data.business || ctx.settings?.business || {};
    const previewDelivery = Boolean(
      ctx.system?.providers?.email?.simulated || ctx.system?.providers?.whatsapp?.simulated
    );

    ctx.setPageMeta({
      title: 'Dashboard',
      subtitle: date(new Date(), { long: true })
    });

    const today = new Date();
    const greetingName = greeting(ctx.user?.name);
    const todayLabel = new Intl.DateTimeFormat('en-IN', {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    }).format(today);

    const attentionCount = (stats.overdue || 0) + (stats.due_today || 0);

    root.innerHTML = html`
      <div class="page dashboard-page">
        <section class="dashboard-hero">
          <div class="hero-copy">
            <p class="eyebrow">${todayLabel}</p>
            <h2>${greetingName}</h2>
            <p class="hero-sub">
              ${urgencyCopy(attentionCount)}
              ${stats.vendor_pending > 0
                ? html` <span class="hero-strong">${money(stats.vendor_pending)}</span> of outsourced work is in motion.`
                : 'Keep the momentum going with your active clients.'}
            </p>
          </div>
          <div class="hero-side">
            <a class="hero-quick" href="#/clients/new">
              <span class="hero-quick-icon">${icon('plus')}</span>
              <span><strong>Add client</strong><small>Build a quotation in a minute</small></span>
            </a>
            <a class="hero-quick" href="#/usage">
              <span class="hero-quick-icon">${icon('chart')}</span>
              <span><strong>Review usage</strong><small>Service & subscription costs</small></span>
            </a>
          </div>
        </section>

        <section class="attention-grid">
          ${statCard({
            label: 'Overdue work',
            value: number(stats.overdue || 0),
            icon: 'alert',
            tone: 'danger',
            href: '#/clients',
            foot: stats.overdue ? 'Needs action now' : 'Nothing overdue'
          })}
          ${statCard({
            label: 'Due today',
            value: number(stats.due_today || 0),
            icon: 'clock',
            tone: 'warning',
            href: '#/clients',
            foot: stats.due_today ? 'Finish before end of day' : 'Clear schedule'
          })}
          ${statCard({
            label: 'Due this week',
            value: number(stats.due_week || 0),
            icon: 'calendar',
            tone: 'info',
            href: '#/clients',
            foot: 'Next 7 days'
          })}
          ${statCard({
            label: 'Active pipeline',
            value: moneyCompact(stats.active_value || 0),
            icon: 'wallet',
            tone: 'accent',
            foot: `${number(stats.open_works || 0)} open ${stats.open_works === 1 ? 'work item' : 'work items'}`
          })}
        </section>

        <div class="dashboard-grid">
          <div class="dashboard-main">
            <section class="card priority-card">
              <div class="card-head">
                <div>
                  <h3 class="card-title">Priority queue</h3>
                  <p class="card-subtitle">Work that needs attention, ordered by due date.</p>
                </div>
                <div class="segmented priority-filters" role="group" aria-label="Filter work">
                  <button type="button" data-filter="all" class="active">All</button>
                  <button type="button" data-filter="overdue">Overdue ${stats.overdue ? html`<span class="filter-count">${stats.overdue}</span>` : ''}</button>
                  <button type="button" data-filter="today">Today</button>
                  <button type="button" data-filter="week">This week</button>
                </div>
              </div>
              <div class="priority-list" id="priority-list">
                ${groups.length
                  ? groups.map(clientGroupRow)
                  : emptyState({
                      icon: 'check-circle',
                      title: 'No open work right now',
                      text: 'When you add work for a client it will appear here, grouped by client.',
                      action: html`<a class="btn btn-primary" href="#/clients/new">${icon('plus')} Add your first client</a>`
                    })}
              </div>
              <div class="priority-empty" id="priority-filter-empty" hidden>
                ${emptyState({ icon: 'filter', title: 'Nothing in this view', text: 'Try another filter to see upcoming work.' })}
              </div>
            </section>

            <section class="card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Outsourced deliveries</h3>
                  <p class="card-subtitle">Vendor work expected today or already overdue.</p>
                </div>
                <span class="badge ${data.outsourced_today.length ? 'badge-warning' : 'badge-success'}">
                  ${data.outsourced_today.length} ${data.outsourced_today.length === 1 ? 'delivery' : 'deliveries'}
                </span>
              </div>
              <div class="card-body outsourced-list">
                ${data.outsourced_today.length
                  ? data.outsourced_today.map(outsourcedRow)
                  : emptyState({
                      icon: 'package',
                      title: 'No vendor deliveries due',
                      text: 'Outsourced work with a due date today will show up here with the vendor to chase.'
                    })}
              </div>
            </section>

            <section class="card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Recently completed</h3>
                  <p class="card-subtitle">Clients who moved to history.</p>
                </div>
                <a class="btn btn-ghost btn-sm" href="#/history">View history ${icon('arrow-up-right')}</a>
              </div>
              <div class="card-body">
                ${data.history.length
                  ? html`<div class="history-mini-list">
                      ${data.history.map(
                        (client) => html`
                          <a class="history-mini" href="#/clients/${client.id}">
                            ${avatar(client.name, 'avatar avatar-sm')}
                            <span class="history-mini-main">
                              <strong>${client.name}</strong>
                              <small>${client.business_name || '—'}</small>
                            </span>
                            <span class="history-mini-amount tabular">${money(client.total_value)}</span>
                            <span class="history-mini-date">${date(client.completed_at)}</span>
                            ${icon('chevron-right', 'icon icon-sm')}
                          </a>
                        `
                      )}
                    </div>`
                  : emptyState({
                      icon: 'folder',
                      title: 'No completed clients yet',
                      text: 'Once a client’s work is finished, mark them complete and they will appear in history.'
                    })}
              </div>
            </section>
          </div>

          <aside class="dashboard-side">
            <section class="card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Upcoming meetings</h3>
                  <p class="card-subtitle">Client calls and check-ins.</p>
                </div>
                ${icon('calendar', 'icon icon-sm muted')}
              </div>
              <div class="card-body">
                ${data.meetings.length
                  ? html`<div class="meeting-list">${data.meetings.map(meetingRow)}</div>`
                  : emptyState({
                      icon: 'calendar',
                      title: 'No meetings scheduled',
                      text: 'Set the next meeting on a client to see it here.'
                    })}
              </div>
            </section>

            <section class="card value-card">
              <div class="value-card-glow"></div>
              <p class="value-label">Open pipeline value</p>
              <strong class="value-amount">${money(stats.active_value || 0)}</strong>
              <div class="value-split">
                <span>
                  <small>Studio revenue</small>
                  <strong>${money(Math.max(0, (Number(stats.active_value) || 0) - (Number(stats.vendor_pending) || 0)))}</strong>
                </span>
                <span>
                  <small>Outsourced</small>
                  <strong>${money(stats.vendor_pending || 0)}</strong>
                </span>
              </div>
              <a class="value-link" href="#/usage">See cost breakdown ${icon('arrow-up-right')}</a>
            </section>

            <section class="card">
              <div class="card-head bordered">
                <div>
                  <h3 class="card-title">Activity</h3>
                  <p class="card-subtitle">Latest updates across the studio.</p>
                </div>
                ${icon('activity', 'icon icon-sm muted')}
              </div>
              <div class="card-body">
                ${data.activity.length
                  ? html`<div class="activity-feed">
                      ${data.activity.map(
                        (item) => html`
                          <div class="activity-item">
                            <span class="activity-icon">${icon(activityIcon(item.action))}</span>
                            <div class="activity-main">
                              <p>${item.message}</p>
                              <small>${relativeTime(item.created_at)}${item.client_name ? ` · ${item.client_name}` : ''}</small>
                            </div>
                          </div>
                        `
                      )}
                    </div>`
                  : emptyState({ icon: 'activity', title: 'No activity yet', text: 'Actions you take will appear here.' })}
              </div>
            </section>

            <section class="side-note">
              <span class="side-note-icon">${icon('sparkles')}</span>
              <div>
                <strong>${business.owner_name || 'Studio'} tip</strong>
                <p>${previewDelivery
                  ? 'Completion messages are prepared for WhatsApp and email — send them in one tap from the Notification centre.'
                  : 'Complete a work item and the client is automatically notified on WhatsApp and email.'}</p>
              </div>
            </section>
          </aside>
        </div>
      </div>
    `.toString();

    const list = root.querySelector('#priority-list');
    const filterEmpty = root.querySelector('#priority-filter-empty');

    /* Filtering now happens at the SERVICE level: a group stays visible if any
       of its services matches, and non-matching services are hidden inside it.
       A group whose services all filter out is hidden entirely. */
    root.querySelectorAll('.priority-filters button').forEach((button) => {
      button.addEventListener('click', () => {
        const filter = button.dataset.filter;
        root.querySelectorAll('.priority-filters button').forEach((item) => item.classList.toggle('active', item === button));
        let visibleRows = 0;
        list.querySelectorAll('.client-group').forEach((group) => {
          let groupVisible = 0;
          group.querySelectorAll('.group-service').forEach((row) => {
            const show = filter === 'all' || row.dataset.bucket === filter;
            row.hidden = !show;
            if (show) groupVisible += 1;
          });
          group.hidden = groupVisible === 0;
          visibleRows += groupVisible;
        });
        filterEmpty.hidden = visibleRows > 0;
        list.hidden = visibleRows === 0;
      });
    });

    /* Expand / collapse a client group. Pure view state, remembered per client. */
    list.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-action="toggle-client-group"]');
      if (!trigger) return;
      const group = trigger.closest('.client-group');
      const services = group?.querySelector('.group-services');
      if (!group || !services) return;
      const willOpen = services.hasAttribute('hidden');
      if (willOpen) services.removeAttribute('hidden');
      else services.setAttribute('hidden', '');
      group.classList.toggle('is-open', willOpen);
      trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      setGroupExpanded(trigger.dataset.id, willOpen);
    });
  }
};
