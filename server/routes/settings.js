import express from 'express';
import fs from 'node:fs/promises';
import { query, queryOne, ping } from '../db.js';
import { asyncRoute, badRequest } from '../lib/http.js';
import { parse, settingsSchema, notificationTestSchema } from '../lib/validation.js';
import { requireAuth } from '../lib/middleware.js';
import { getSettings, updateSettings } from '../lib/settings.js';
import { providerInfo } from '../lib/provider-info.js';
import { queueTestNotification, drainNotifications } from '../lib/notify.js';
import { drainTeamAlerts, queueTeamAlert, telegramSettings } from '../lib/team-alerts.js';
import { telegramProviderInfo } from '../providers/telegram.js';
import { logActivity } from '../lib/activity.js';
import config from '../config.js';

const router = express.Router();
router.use(requireAuth);

async function systemInfo() {
  const [dbOk, sample, users, packageJson] = await Promise.all([
    ping(),
    queryOne('SELECT count(*)::int AS count FROM clients WHERE is_sample = true'),
    queryOne('SELECT count(*)::int AS count FROM users'),
    fs
      .readFile(new URL('../../package.json', import.meta.url), 'utf8')
      .then((raw) => JSON.parse(raw))
      .catch(() => ({ version: '1.0.0' }))
  ]);
  return {
    appUrl: config.appUrl,
    appPort: config.port,
    database: { connected: dbOk },
    sampleClients: sample?.count ?? 0,
    users: users?.count ?? 0,
    version: packageJson.version,
    environment: config.env,
    providers: providerInfo()
  };
}

router.get(
  '/',
  asyncRoute(async (_req, res) => {
    const settings = await getSettings({ fresh: true });
    res.json({ settings, system: await systemInfo() });
  })
);

router.put(
  '/',
  asyncRoute(async (req, res) => {
    const patch = parse(settingsSchema, req.body);
    const settings = await updateSettings(patch);
    await logActivity({
      actorId: req.user.id,
      action: 'settings.updated',
      message: 'Business settings and message templates updated.'
    });
    res.json({ settings, system: await systemInfo() });
  })
);

router.post(
  '/test-notification',
  asyncRoute(async (req, res) => {
    const data = parse(notificationTestSchema, req.body);
    const created = await queueTestNotification({
      channel: data.channel,
      recipient: data.recipient.trim(),
      actorId: req.user.id
    });
    await drainNotifications({ limit: 5, maxBatches: 2 });
    const row = await queryOne('SELECT * FROM notifications WHERE id = $1', [created.id]);
    res.status(201).json({ notification: row });
  })
);

router.post(
  '/test-telegram',
  asyncRoute(async (req, res) => {
    const settings = await getSettings({ fresh: true });
    const telegram = telegramSettings(settings);
    if (!telegram.enabled) throw badRequest('Enable Telegram alerts first.');
    if (telegram.chatIds.length === 0) throw badRequest('Add at least one Telegram chat ID first.');
    if (!telegramProviderInfo().ready) {
      throw badRequest('Set TELEGRAM_CRM_BOT_TOKEN in .env and restart the app.');
    }

    const rows = await queueTeamAlert({
      kind: 'test',
      body: `This is a test alert from the ${settings.business.name} CRM. If you can read this, Telegram delivery is working.`,
      settings
    });
    if (!rows.length) throw badRequest('The Telegram test alert could not be queued.');
    await drainTeamAlerts({ limit: 5, maxBatches: 2 });
    const row = await queryOne('SELECT status, error FROM team_alerts WHERE id = $1', [rows[0].id]);
    await logActivity({
      actorId: req.user.id,
      action: 'notification.test',
      message: 'Test Telegram alert sent to the team.'
    });
    res.status(201).json({ alert: row });
  })
);

router.delete(
  '/sample-data',
  asyncRoute(async (req, res) => {
    const result = await queryOne(
      `WITH deleted AS (DELETE FROM clients WHERE is_sample = true RETURNING id)
       SELECT count(*)::int AS count FROM deleted`
    );
    await query("DELETE FROM notifications WHERE client_id IS NULL AND kind = 'test'");
    await logActivity({
      actorId: req.user.id,
      action: 'sample.removed',
      message: `Sample data cleared (${result?.count ?? 0} clients).`
    });
    res.json({ removedClients: result?.count ?? 0 });
  })
);

export default router;
