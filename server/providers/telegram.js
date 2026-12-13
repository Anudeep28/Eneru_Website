import config from '../config.js';

const MAX_TEXT = 4000;

/** Delivery configuration visible to the Settings screen (never exposes the token). */
export function telegramProviderInfo() {
  const ready = Boolean(config.telegram?.botToken);
  return {
    mode: ready ? 'bot' : 'unconfigured',
    label: 'Telegram Bot',
    ready,
    hint: ready
      ? 'Team alerts are delivered through the Telegram Bot API.'
      : 'Add TELEGRAM_CRM_BOT_TOKEN to .env and restart the app.'
  };
}

/**
 * Send a plain-text message to one Telegram chat.
 * Returns { status: 'sent', provider: 'telegram', messageId }.
 */
export async function sendTelegram({ chatId, text }) {
  const token = config.telegram?.botToken;
  if (!token) throw new Error('TELEGRAM_CRM_BOT_TOKEN is not set in .env.');
  const chat = String(chatId || '').trim();
  if (!chat) throw new Error('No Telegram chat ID configured.');
  const body = String(text || '').trim();
  if (!body) throw new Error('Empty Telegram message.');
  const clipped = body.length > MAX_TEXT ? `${body.slice(0, MAX_TEXT - 1)}…` : body;

  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: clipped, disable_web_page_preview: true })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.ok) {
    const description = data?.description || `Telegram API responded ${response.status}`;
    throw new Error(description);
  }
  return { status: 'sent', provider: 'telegram', messageId: data?.result?.message_id ?? null };
}
