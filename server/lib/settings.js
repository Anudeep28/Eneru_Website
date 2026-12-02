import { query } from '../db.js';
import { defaultSettings, mergeDeep } from '../defaults.js';

const SETTINGS_KEYS = ['business', 'quote', 'notifications'];

let cache = null;
let cacheAt = 0;
const CACHE_MS = 3_000;

/**
 * Read all settings, merged over defaults so new keys appear automatically.
 * Cached briefly to keep dashboard queries cheap.
 */
export async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < CACHE_MS) return cache;
  const { rows } = await query('SELECT key, value FROM app_settings');
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  const settings = mergeDeep(defaultSettings, stored);
  cache = settings;
  cacheAt = Date.now();
  return settings;
}

export async function getSettingSection(section) {
  const settings = await getSettings();
  return settings[section] ?? {};
}

/** Deep-merge and persist one or more settings sections. */
export async function updateSettings(patch) {
  const current = await getSettings({ fresh: true });
  const merged = mergeDeep(current, patch);
  for (const key of SETTINGS_KEYS) {
    await query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(merged[key])]
    );
  }
  cache = merged;
  cacheAt = Date.now();
  return merged;
}

export function invalidateSettingsCache() {
  cache = null;
  cacheAt = 0;
}

/** Shape safe to expose to the browser (no provider secrets live in settings anyway). */
export async function publicSettings() {
  const settings = await getSettings({ fresh: true });
  return {
    business: settings.business,
    quote: settings.quote,
    notifications: settings.notifications
  };
}
