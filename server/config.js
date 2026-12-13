import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

const bool = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const int = (value, fallback) => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const port = int(env.APP_PORT, 3000);
const appUrl = (env.APP_URL || `http://localhost:${port}`).replace(/\/+$/, '');
const databaseUrl =
  env.DATABASE_URL ||
  `postgresql://crm_admin:CHANGE_ME@127.0.0.1:5435/eneru_crm`;

export const config = {
  root,
  env: env.NODE_ENV || 'development',
  isProduction: (env.NODE_ENV || 'development') === 'production',
  port,
  host: env.APP_HOST || '0.0.0.0',
  appUrl,
  trustProxy: bool(env.TRUST_PROXY, false),
  sessionTtlDays: int(env.SESSION_TTL_DAYS, 7),
  cookieSecure: bool(env.COOKIE_SECURE, false),
  db: {
    connectionString: databaseUrl,
    ssl: bool(env.DB_SSL, false) ? { rejectUnauthorized: false } : false,
    max: int(env.DB_POOL_MAX, 10)
  },
  localDb: {
    pgBin: env.PG_BIN || 'C:\\Program Files\\PostgreSQL\\17\\bin',
    dataDir: path.resolve(root, env.PG_DATA || '.pgdata'),
    port: int(env.PG_PORT, 5434)
  },
  admin: {
    name: env.ADMIN_NAME || 'Anudeep',
    email: env.ADMIN_EMAIL || '',
    password: env.ADMIN_PASSWORD || ''
  },
  email: {
    mode: (env.EMAIL_MODE || 'console').toLowerCase(),
    from: env.EMAIL_FROM || 'Eneru <bhagyashree@eneruopc.in>',
    replyTo: env.EMAIL_REPLY_TO || '',
    smtp: {
      host: env.SMTP_HOST || '',
      port: int(env.SMTP_PORT, 587),
      secure: bool(env.SMTP_SECURE, false),
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || ''
    },
    resendApiKey: env.RESEND_API_KEY || ''
  },
  whatsapp: {
    mode: (env.WHATSAPP_MODE || 'link').toLowerCase(),
    cloudToken: env.WHATSAPP_CLOUD_TOKEN || '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
    templateName: env.WHATSAPP_TEMPLATE_NAME || '',
    templateLang: env.WHATSAPP_TEMPLATE_LANG || 'en',
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID || '',
      authToken: env.TWILIO_AUTH_TOKEN || '',
      from: env.TWILIO_WHATSAPP_FROM || ''
    }
  },
  telegram: {
    botToken: env.TELEGRAM_CRM_BOT_TOKEN || ''
  },
  defaultCountryCode: (env.DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, '')
};

/** Absolute path inside the project. */
export const projectPath = (...parts) => path.join(root, ...parts);

export default config;
