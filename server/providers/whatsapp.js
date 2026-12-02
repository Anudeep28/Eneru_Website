import config from '../config.js';
import { normalisePhone } from '../lib/util.js';

export function whatsappLink(number, text) {
  const digits = normalisePhone(number, config.defaultCountryCode);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export function whatsappProviderInfo() {
  const mode = config.whatsapp.mode;
  if (mode === 'cloud') {
    const ready = Boolean(config.whatsapp.cloudToken && config.whatsapp.phoneNumberId);
    return {
      mode: 'cloud',
      label: 'Meta WhatsApp Cloud API',
      ready,
      hint: ready
        ? 'Messages are delivered through the official WhatsApp Cloud API.'
        : 'Add WHATSAPP_CLOUD_TOKEN and WHATSAPP_PHONE_NUMBER_ID to .env.'
    };
  }
  if (mode === 'twilio') {
    const { accountSid, authToken, from } = config.whatsapp.twilio;
    const ready = Boolean(accountSid && authToken && from);
    return {
      mode: 'twilio',
      label: 'Twilio WhatsApp',
      ready,
      hint: ready ? 'Messages are delivered through Twilio.' : 'Add the TWILIO_* values to .env.'
    };
  }
  return {
    mode: 'link',
    label: 'Click-to-send (WhatsApp link)',
    ready: true,
    simulated: true,
    hint: 'Messages are prepared and stored; use the WhatsApp button in Notification centre to send them from your own number in one tap.'
  };
}

async function sendViaCloud({ to, body }) {
  const { cloudToken, phoneNumberId, templateName, templateLang } = config.whatsapp;
  const recipient = normalisePhone(to, config.defaultCountryCode);
  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;

  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLang || 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: body.slice(0, 1000) }]
            }
          ]
        }
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient,
        type: 'text',
        text: { preview_url: true, body }
      };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cloudToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.error?.message || `WhatsApp API responded ${response.status}`;
    throw new Error(message);
  }
  return {
    status: 'sent',
    provider: 'whatsapp_cloud',
    messageId: data?.messages?.[0]?.id ?? null
  };
}

async function sendViaTwilio({ to, body }) {
  const { accountSid, authToken, from } = config.whatsapp.twilio;
  const recipient = normalisePhone(to, config.defaultCountryCode);
  const params = new URLSearchParams({
    From: from.startsWith('whatsapp:') ? from : `whatsapp:${from}`,
    To: `whatsapp:+${recipient}`,
    Body: body
  });
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.message || `Twilio responded ${response.status}`);
  return { status: 'sent', provider: 'twilio', messageId: data?.sid ?? null };
}

/**
 * Send (or simulate) a WhatsApp message.
 * Returns { status: 'sent'|'simulated', provider, messageId?, link? }.
 */
export async function sendWhatsApp({ to, body }) {
  const link = whatsappLink(to, body);
  if (!link) throw new Error('Client has no valid mobile number for WhatsApp.');

  const mode = config.whatsapp.mode;
  if (mode === 'cloud' && whatsappProviderInfo().ready) return sendViaCloud({ to, body });
  if (mode === 'twilio' && whatsappProviderInfo().ready) return sendViaTwilio({ to, body });

  console.log(`[whatsapp:preview] to=${normalisePhone(to, config.defaultCountryCode)} :: ${body.slice(0, 120)}…`);
  return { status: 'simulated', provider: 'whatsapp_link', link };
}
