/**
 * Database setup: apply migrations, seed the service catalogue, default settings
 * and (optionally) the first admin account.
 *
 *   npm run setup
 *   npm run db:reset -- --yes     (drops every table first)
 *
 * Safe to run repeatedly — existing data and edited settings are preserved.
 */
import { pool, query, queryOne, closePool } from './db.js';
import { runMigrations, resetSchema } from './migrate.js';
import { defaultCatalog, defaultSettings, mergeDeep } from './defaults.js';
import { hashPassword, countUsers } from './lib/auth.js';
import config from './config.js';

const args = new Set(process.argv.slice(2));
const shouldReset = args.has('--reset');

async function seedCatalog(log) {
  let inserted = 0;
  for (const item of defaultCatalog) {
    const result = await query(
      `INSERT INTO services_catalog (name, category, is_system, sort_order)
       SELECT $1, $2, true, $3
       WHERE NOT EXISTS (SELECT 1 FROM services_catalog WHERE lower(name) = lower($1))`,
      [item.name, item.category, item.sort]
    );
    inserted += result.rowCount;
  }
  log(`✓ Service catalogue ready (${defaultCatalog.length} default services, ${inserted} added).`);
}

async function seedSettings(log) {
  for (const [key, value] of Object.entries(defaultSettings)) {
    const existing = await queryOne('SELECT value FROM app_settings WHERE key = $1', [key]);
    if (!existing) {
      await query('INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb)', [key, JSON.stringify(value)]);
    } else {
      const merged = mergeDeep(defaultSettings[key], existing.value);
      await query('UPDATE app_settings SET value = $2::jsonb WHERE key = $1', [key, JSON.stringify(merged)]);
    }
  }
  log('✓ Default business settings and message templates ready.');
}

async function seedAdmin(log) {
  const users = await countUsers();
  if (users > 0) {
    log('✓ Admin account already exists — skipping bootstrap admin.');
    return;
  }
  if (!config.admin.email || !config.admin.password) {
    log('! No admin account yet. Open the app and complete the first-run setup screen.');
    return;
  }
  const passwordHash = await hashPassword(config.admin.password);
  await query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, 'admin')`,
    [config.admin.name || 'Admin', config.admin.email.toLowerCase(), passwordHash]
  );
  log(`✓ Admin account created for ${config.admin.email}`);
  log('  Change the password from Settings after your first login.');
}

async function main() {
  const log = (message) => console.log(message);
  log('');
  log('  Eneru CRM — database setup');
  log('  ------------------------------------');
  log(`  Database: ${config.db.connectionString.replace(/:\/\/[^@]*@/, '://***@')}`);

  if (shouldReset) {
    if (!args.has('--yes')) {
      log('');
      log('! Refusing to drop existing data without --yes.');
      log('  Run:  npm run db:reset -- --yes');
      await closePool();
      process.exitCode = 1;
      return;
    }
    log('! Dropping all CRM tables (reset requested)...');
    await resetSchema();
  }

  await runMigrations({ log });
  await seedCatalog(log);
  await seedSettings(log);
  await seedAdmin(log);

  log('');
  log('  Setup complete. Start the app with:  npm start');
  log(`  Open: ${config.appUrl}`);
  log('');
  await closePool();
}

main().catch(async (error) => {
  console.error('');
  console.error('Setup failed:', error.message);
  if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
    console.error('Start the local database first with:  npm run db:start');
    console.error('Or point DATABASE_URL in .env at your PostgreSQL server.');
  }
  if (['28P01', '28000'].includes(error.code)) {
    console.error('Database rejected the credentials in DATABASE_URL.');
  }
  await closePool().catch(() => {});
  process.exitCode = 1;
});
