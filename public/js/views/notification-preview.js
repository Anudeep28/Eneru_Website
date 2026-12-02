import { api } from '../api.js';
import {
  html,
  icon,
  openModal,
  statusBadge,
  channelBadge,
  dateTime,
  safeExternalUrl,
  copyText,
  toast,
  truncate
} from '../ui.js';

/**
 * Full message preview with send-again / retry controls.
 * `onChanged` is called after a retry so the caller can refresh its list.
 */
export function showNotificationPreview(notification, { onChanged } = {}) {
  const payload = notification.payload || {};
  const whatsappLink = safeExternalUrl(payload.whatsapp_link);
  const mailtoLink = safeExternalUrl(payload.mailto_link);
  const isRetryable = ['failed', 'pending', 'simulated'].includes(notification.status);
  const clientLink = notification.client_id ? `#/clients/${notification.client_id}` : null;

  const body = html`
    <div class="notification-preview">
      <div class="preview-meta">
        ${channelBadge(notification.channel)}
        ${statusBadge(notification.status)}
        <span class="muted tiny">To ${notification.recipient}</span>
        <span class="muted tiny">${dateTime(notification.created_at)}</span>
      </div>
      ${notification.subject ? html`<h3 class="preview-subject">${notification.subject}</h3>` : ''}
      <pre class="preview-body">${notification.body}</pre>
      ${notification.error ? html`<div class="callout callout-danger mt-2">${icon('alert')}<div>${notification.error}</div></div>` : ''}
      <div class="preview-links">
        ${whatsappLink !== '#'
          ? html`<a class="btn btn-secondary" href="${whatsappLink}" target="_blank" rel="noopener noreferrer">${icon('whatsapp')} Open in WhatsApp</a>`
          : ''}
        ${mailtoLink !== '#'
          ? html`<a class="btn btn-secondary" href="${mailtoLink}" target="_blank" rel="noopener noreferrer">${icon('mail')} Open in mail app</a>`
          : ''}
        <button class="btn btn-outline" type="button" data-copy-body>${icon('copy')} Copy message</button>
        ${clientLink ? html`<a class="btn btn-ghost" href="${clientLink}">${icon('users')} Open client</a>` : ''}
      </div>
      ${notification.provider === 'whatsapp_link' || notification.provider === 'email_console'
        ? html`<p class="hint mt-2">Preview mode — this message was prepared but not delivered. Use the buttons above to send it from your own WhatsApp or email app.</p>`
        : ''}
    </div>
  `;

  const modal = openModal({
    title: truncate(notification.subject || 'Message preview', 80),
    subtitle: `${notification.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} · ${notification.kind}`,
    size: 'lg',
    body,
    footer: html`
      ${isRetryable
        ? html`<button class="btn btn-outline" type="button" data-retry>${icon('refresh')} Retry delivery</button>`
        : ''}
      <button class="btn btn-primary" type="button" data-close>Close</button>
    `
  });

  modal.element.querySelector('[data-copy-body]')?.addEventListener('click', async () => {
    const ok = await copyText(notification.body);
    toast(ok ? 'Message copied to clipboard.' : 'Could not copy the message.', ok ? 'success' : 'error');
  });
  modal.element.querySelector('[data-close]')?.addEventListener('click', () => modal.close());
  modal.element.querySelector('[data-retry]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api(`/notifications/${notification.id}/retry`, { method: 'POST' });
      toast('Message queued again.', 'success');
      modal.close();
      onChanged?.();
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  });
  return modal;
}

export default showNotificationPreview;
