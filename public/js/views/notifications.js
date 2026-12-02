import { api } from '../api.js';
import {
  html,
  icon,
  statusBadge,
  channelBadge,
  statCard,
  emptyState,
  dateTime,
  relativeTime,
  truncate,
  toast,
  number,
  pluralize
} from '../ui.js';
import { showNotificationPreview } from './notification-preview.js';

const KIND_LABELS = {
  welcome: 'Welcome + quotation',
  quote: 'Quotation',
  completion: 'Work completed',
  thank_you: 'Thank-you note',
  custom: 'Custom message',
  test: 'Test message'
};

const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'sent', label: 'Delivered' },
  { value: 'simulated', label: 'Preview' },
  { value: 'pending', label: 'Queued' },
  { value: 'failed', label: 'Failed' }
];

export default {
  async mount({ root, ctx }) {
    let data = await api('/notifications?limit=100');
    let counts = data.counts || {};
    const filter = { status: 'all', channel: 'all' };
    let pollTimer = null;

    ctx.setPageMeta({
      title: 'Notification centre',
      subtitle: 'Every welcome, quotation and completion message — and whether it was delivered.'
    });

    function visibleNotifications() {
      return (data.notifications || []).filter((notification) => {
        const statusMatch =
          filter.status === 'all' ||
          (filter.status === 'pending'
            ? ['pending', 'sending'].includes(notification.status)
            : notification.status === filter.status);
        const channelMatch = filter.channel === 'all' || notification.channel === filter.channel;
        return statusMatch && channelMatch;
      });
    }

    function notificationRow(notification) {
      return html`
        <button class="notification-row" type="button" data-notification="${notification.id}">
          <span class="message-channel ${notification.channel}">
            ${icon(notification.channel === 'whatsapp' ? 'whatsapp' : 'mail')}
          </span>
          <span class="notification-main">
            <span class="notification-top">
              <strong>${notification.subject || KIND_LABELS[notification.kind] || 'Message'}</strong>
              ${statusBadge(notification.status)}
              ${notification.channel === 'whatsapp' && notification.status === 'simulated'
                ? html`<span class="badge badge-accent">Tap to send</span>`
                : ''}
            </span>
            <span class="notification-sub">
              ${notification.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} to ${notification.recipient}
              ${notification.client_name ? html` · ${notification.client_name}` : ''}
            </span>
            <span class="notification-snippet">${truncate(notification.body, 150)}</span>
          </span>
          <span class="notification-side">
            <span class="notification-time">${relativeTime(notification.created_at)}</span>
            <span class="notification-kind">${KIND_LABELS[notification.kind] || notification.kind}</span>
          </span>
        </button>
      `;
    }

    async function refresh() {
      data = await api('/notifications?limit=100');
      counts = data.counts || {};
      paint();
    }

    function schedulePoll() {
      clearInterval(pollTimer);
      const hasPending = (counts.pending || 0) + (counts.sending || 0) > 0;
      if (!hasPending) return;
      pollTimer = setInterval(async () => {
        if (document.hidden) return;
        try {
          await refresh();
        } catch {
          /* quiet */
        }
      }, 12_000);
    }

    function paint() {
      const list = visibleNotifications();
      const providers = ctx.system?.providers || {};
      const simulated = (providers.email?.simulated || providers.whatsapp?.simulated) ?? true;
      const statusCounts = {
        all: counts.total || 0,
        sent: counts.sent || 0,
        simulated: counts.simulated || 0,
        pending: (counts.pending || 0) + (counts.sending || 0),
        failed: counts.failed || 0
      };

      root.innerHTML = html`
        <div class="page notifications-page">
          <div class="page-intro">
            <div>
              <p class="eyebrow">Outbox</p>
              <h2>Notification centre</h2>
              <p>Welcome and quotation messages go out when a client is added. Completion messages go out when a work item is done.</p>
            </div>
            <div class="page-intro-actions">
              <button class="btn btn-outline" type="button" id="notifications-refresh">${icon('refresh')} Refresh</button>
              <a class="btn btn-primary" href="#/settings">${icon('settings')} Delivery settings</a>
            </div>
          </div>

          ${simulated
            ? html`<div class="callout notification-mode-callout">
                ${icon('sparkles')}
                <div>
                  <strong>Preview mode is on.</strong>
                  <p>Messages are composed and logged here but not delivered automatically. Open any message and tap “Open in WhatsApp” or “Open in mail app” to send it from your own account. Configure a delivery provider in the <code>.env</code> file (see README) and restart to deliver automatically.</p>
                </div>
              </div>`
            : ''}

          <section class="summary-grid summary-grid-4">
            ${statCard({ label: 'All messages', value: number(statusCounts.all), icon: 'message', tone: 'accent', foot: 'Lifetime' })}
            ${statCard({ label: 'Delivered', value: number(statusCounts.sent), icon: 'check-circle', tone: 'success', foot: 'Sent successfully' })}
            ${statCard({ label: 'Preview / ready', value: number(statusCounts.simulated), icon: 'external', tone: 'info', foot: 'Send in one tap' })}
            ${statCard({ label: 'Needs attention', value: number((counts.failed || 0) + (counts.pending || 0)), icon: 'alert', tone: counts.failed ? 'danger' : 'warning', foot: `${counts.failed || 0} failed · ${statusCounts.pending} queued` })}
          </section>

          <div class="card toolbar-card">
            <div class="toolbar notification-toolbar">
              <div class="segmented" id="notification-status-filter">
                ${STATUS_FILTERS.map(
                  (item) => html`<button type="button" data-status="${item.value}" class="${filter.status === item.value ? 'active' : ''}">
                    ${item.label}
                    <span class="filter-count">${statusCounts[item.value] ?? 0}</span>
                  </button>`
                )}
              </div>
              <div class="toolbar-spacer"></div>
              <div class="segmented" id="notification-channel-filter">
                <button type="button" data-channel="all" class="${filter.channel === 'all' ? 'active' : ''}">All</button>
                <button type="button" data-channel="whatsapp" class="${filter.channel === 'whatsapp' ? 'active' : ''}">WhatsApp</button>
                <button type="button" data-channel="email" class="${filter.channel === 'email' ? 'active' : ''}">Email</button>
              </div>
            </div>
          </div>

          <div class="card notifications-card">
            ${list.length
              ? html`<div class="notification-list">${list.map(notificationRow)}</div>`
              : emptyState({
                  icon: 'bell',
                  title: 'No messages in this view',
                  text: 'Messages are created automatically when you add a client or complete a work item.',
                  action: html`<a class="btn btn-primary" href="#/clients/new">${icon('plus')} Add a client</a>`
                })}
          </div>

          <p class="page-footnote">
            ${icon('shield')}
            ${number(list.length)} ${pluralize(list.length, 'message')} shown (latest 100). Simulated messages are kept so you can see exactly what the client would receive.
          </p>
        </div>
      `;

      root.querySelector('#notifications-refresh')?.addEventListener('click', async () => {
        try {
          await refresh();
          toast('Notification centre refreshed.', 'success');
        } catch (error) {
          toast(error.message, 'error');
        }
      });

      root.querySelectorAll('[data-status]').forEach((button) => {
        button.addEventListener('click', () => {
          filter.status = button.dataset.status;
          paint();
        });
      });
      root.querySelectorAll('[data-channel]').forEach((button) => {
        button.addEventListener('click', () => {
          filter.channel = button.dataset.channel;
          paint();
        });
      });
      root.querySelectorAll('[data-notification]').forEach((button) => {
        button.addEventListener('click', () => {
          const notification = data.notifications.find((item) => item.id === button.dataset.notification);
          if (notification) showNotificationPreview(notification, { onChanged: refresh });
        });
      });
      schedulePoll();
    }

    ctx.onCleanup(() => clearInterval(pollTimer));
    paint();
  }
};
