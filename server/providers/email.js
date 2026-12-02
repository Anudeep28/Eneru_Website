import nodemailer from 'nodemailer';
import config from '../config.js';
import { escapeHtml } from '../lib/util.js';

let transporter = null;

export function emailProviderInfo() {
  const mode = config.email.mode;
  if (mode === 'smtp') {
    const { host, user, pass } = config.email.smtp;
    const ready = Boolean(host && user && pass);
    return {
      mode: 'smtp',
      label: 'Email via SMTP',
      ready,
      hint: ready ? `Sending from ${config.email.smtp.host}.` : 'Add SMTP_HOST, SMTP_USER and SMTP_PASS to .env.'
    };
  }
  if (mode === 'resend') {
    const ready = Boolean(config.email.resendApiKey);
    return {
      mode: 'resend',
      label: 'Email via Resend',
      ready,
      hint: ready ? 'Sending through Resend.' : 'Add RESEND_API_KEY to .env.'
    };
  }
  return {
    mode: 'console',
    label: 'Email preview mode',
    ready: true,
    simulated: true,
    hint: 'Emails are composed and stored in Notification centre but not delivered. Configure SMTP in .env to send for real.'
  };
}

function getTransporter() {
  if (!transporter) {
    const { host, port, secure, user, pass } = config.email.smtp;
    transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000
    });
  }
  return transporter;
}

/** Wrap a plain-text message in a clean, brand-aware HTML email. */
export function renderEmailHtml({ text, business = {}, ctaUrl, ctaLabel }) {
  const accent = business.accent || '#7c3aed';
  const company = escapeHtml(business.name || 'Eneru');
  const owner = escapeHtml(business.owner_name || '');
  const contact = [
    business.email ? escapeHtml(business.email) : '',
    business.phone ? escapeHtml(business.phone) : '',
    business.website ? escapeHtml(business.website) : ''
  ]
    .filter(Boolean)
    .join(' &nbsp;·&nbsp; ');

  const bodyHtml = escapeHtml(text)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.trim() === '' ? '<div style="height:10px"></div>' : `<div style="margin:0 0 6px">${line.replace(/  /g, ' &nbsp; ')}</div>`))
    .join('');

  const cta = ctaUrl
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 8px">
         <tr><td style="border-radius:10px;background:${accent}">
           <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 24px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:10px">${escapeHtml(ctaLabel || 'View quotation')}</a>
         </td></tr>
       </table>`
    : '';

  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${company}</title></head>
<body style="margin:0;padding:0;background:#f5f4fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#232033">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f4fa;padding:28px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e9e6f2">
        <tr><td style="height:6px;background:${accent}"></td></tr>
        <tr><td style="padding:28px 30px 6px">
          <div style="font-size:19px;font-weight:700;letter-spacing:-.2px">${company}</div>
          <div style="font-size:12px;color:#8b849f;margin-top:3px">${escapeHtml(business.tagline || 'AI Solutions & Software Studio')}</div>
        </td></tr>
        <tr><td style="padding:14px 30px 26px;font-size:14.5px;line-height:1.62;color:#3b3550">${bodyHtml}${cta}</td></tr>
        <tr><td style="padding:18px 30px;background:#faf9fd;border-top:1px solid #efecf6;font-size:12px;color:#8b849f;line-height:1.6">
          ${contact || `${company}`}<br>
          ${owner ? `${owner} · ` : ''}${company}
        </td></tr>
      </table>
      <div style="max-width:580px;margin:14px auto 0;font-size:11px;color:#a49db5;line-height:1.5">
        You are receiving this message because you enquired about our services.
      </div>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * Send (or simulate) an email.
 * attachments: [{ filename, content: Buffer }]
 */
export async function sendEmail({ to, subject, text, html, attachments = [], replyTo }) {
  const mode = config.email.mode;
  const info = emailProviderInfo();

  if (mode === 'smtp' && info.ready) {
    const result = await getTransporter().sendMail({
      from: config.email.from,
      to,
      subject,
      text,
      html: html || renderEmailHtml({ text }),
      replyTo: replyTo || config.email.replyTo || undefined,
      attachments: attachments.map((file) => ({
        filename: file.filename,
        content: file.content,
        contentType: 'application/pdf'
      }))
    });
    return { status: 'sent', provider: 'smtp', messageId: result.messageId ?? null };
  }

  if (mode === 'resend' && info.ready) {
    const payload = {
      from: config.email.from,
      to: [to],
      subject,
      text,
      html: html || renderEmailHtml({ text }),
      ...(attachments.length
        ? { attachments: attachments.map((file) => ({ filename: file.filename, content: file.content.toString('base64') })) }
        : {})
    };
    if (config.email.replyTo) payload.reply_to = config.email.replyTo;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.email.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.message || `Resend responded ${response.status}`);
    return { status: 'sent', provider: 'resend', messageId: data?.id ?? null };
  }

  console.log(`[email:preview] to=${to} subject="${subject}" (${text.length} chars${attachments.length ? `, ${attachments.length} attachment(s)` : ''})`);
  return { status: 'simulated', provider: 'email_console' };
}
