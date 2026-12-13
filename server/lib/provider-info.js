import { emailProviderInfo } from '../providers/email.js';
import { whatsappProviderInfo } from '../providers/whatsapp.js';
import { telegramProviderInfo } from '../providers/telegram.js';
import config from '../config.js';

/** Delivery configuration visible to the Settings screen (never exposes secrets). */
export function providerInfo() {
  return {
    email: emailProviderInfo(),
    whatsapp: whatsappProviderInfo(),
    telegram: telegramProviderInfo(),
    quoteBaseUrl: config.appUrl
  };
}
