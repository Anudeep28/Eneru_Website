import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import config from './config.js';
import { ping, closePool } from './db.js';
import { securityHeaders, csrfCookieMiddleware, csrfProtection, rateLimit, errorHandler, clientIp } from './lib/http.js';
import { attachSession } from './lib/middleware.js';
import { startNotificationWorker } from './lib/notify.js';
import { startReminderWorker } from './lib/reminders.js';
import { startTeamAlertWorker } from './lib/team-alerts.js';
import { deleteExpiredSessions } from './lib/auth.js';
import authRoutes from './routes/auth.js';
import clientRoutes, { servicesRouter, softwareRouter, tasksRouter, purchasesRouter, journalRouter } from './routes/clients.js';
import catalogRoutes from './routes/catalog.js';
import dashboardRoutes from './routes/dashboard.js';
import usageRoutes from './routes/usage.js';
import notificationRoutes from './routes/notifications.js';
import settingsRoutes from './routes/settings.js';
import { apiPublicRouter, quoteRouter } from './routes/public.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(securityHeaders);
  app.use(csrfCookieMiddleware);
  app.use(express.json({ limit: '1mb' }));

  // Canonical privacy URL (and the legacy variants point at it).
  app.get(['/privacy-policy', '/privacy.html'], (_req, res) => res.redirect(301, '/privacy'));

  // Static assets never need a session lookup.
  //
  // Cache policy: JS and CSS are served with ETag-backed `no-cache`, not a
  // max-age. This app is unbundled native ES modules — app.js does
  // `import './views/client-detail.js'`, and the browser resolves that relative
  // specifier without any hash of its own. A long max-age therefore let a tab
  // that stayed open across a deploy keep running stale modules for up to an
  // hour, which looked exactly like "the button does nothing" because the old
  // handler was still in memory. `no-cache` still allows a cached copy to be
  // reused, but forces revalidation (a cheap 304 when unchanged), so the code
  // the browser runs always matches what the server has.
  app.use(
    express.static(path.join(config.root, 'public'), {
      index: false,
      dotfiles: 'deny',
      etag: true,
      lastModified: true,
      maxAge: 0,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
        // Revalidate every load; content-hash-free assets must never go stale.
        else if (filePath.endsWith('.js') || filePath.endsWith('.css')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
        // Images/fonts are content-addressed by filename in practice and safe.
        else {
          res.setHeader('Cache-Control', config.isProduction ? 'public, max-age=86400' : 'no-cache');
        }
      }
    })
  );

  app.use(attachSession);

  // Health check (no auth) — used by setup scripts and uptime checks.
  app.get('/api/health', async (_req, res) => {
    const connected = await ping();
    res.status(connected ? 200 : 503).json({
      ok: connected,
      database: connected ? 'connected' : 'unreachable',
      app: 'eneru-crm',
      time: new Date().toISOString()
    });
  });

  // Public branding for the sign-in screen.
  app.use('/api/public', apiPublicRouter);

  app.use('/api', csrfProtection);

  // Auth rate limits.
  app.use(
    '/api/auth/login',
    rateLimit({
      windowMs: 15 * 60_000,
      max: 40,
      keyFn: (req) => `authip:${clientIp(req)}`,
      message: 'Too many sign-in attempts from this device. Please wait a few minutes.'
    }),
    rateLimit({
      windowMs: 15 * 60_000,
      max: 10,
      keyFn: (req) => `login:${clientIp(req)}:${String(req.body?.email || '').toLowerCase()}`,
      message: 'Too many sign-in attempts for this account. Please wait 15 minutes.'
    })
  );
  app.use(
    '/api/auth/setup',
    rateLimit({
      windowMs: 60 * 60_000,
      max: 8,
      keyFn: (req) => `setup:${clientIp(req)}`,
      message: 'Too many setup attempts. Please wait an hour.'
    })
  );

  app.use('/api/auth', authRoutes);
  app.use('/api/clients', clientRoutes);
  app.use('/api/services', servicesRouter);
  app.use('/api/software', softwareRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/purchases', purchasesRouter);
  app.use('/api/journal', journalRouter);
  app.use('/api/catalog', catalogRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/usage', usageRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/settings', settingsRoutes);

  // Client-facing quotations (no authentication).
  app.use(quoteRouter);

  // ---------------------------------------------------------------------
  // Public marketing site at the domain root (www.eneruopc.in).
  // The CRM lives behind /login and /app, and the site's Login button
  // (top-right) points here.
  // ---------------------------------------------------------------------
  const siteIndex = () => path.join(config.root, 'public', 'site', 'index.html');

  app.get('/', (req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(siteIndex(), (error) => (error ? next(error) : undefined));
  });
  app.get('/site', (_req, res) => res.redirect(301, '/'));

  // Privacy policy — a stable, linkable URL for forms, business listings,
  // WhatsApp profiles and email footers.
  app.get('/privacy', (req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.sendFile(path.join(config.root, 'public', 'site', 'privacy.html'), (error) =>
      error ? next(error) : undefined
    );
  });

  // CRM app shell.
  // Rewrite asset URLs with a content hash so a phone that cached an older
  // bundle is forced to fetch the new one. Without this, mobile browsers can
  // keep serving stale CSS/JS despite `Cache-Control: no-cache`, leaving the
  // user looking at a UI we already replaced.
  const assetHash = (() => {
    return (relPath) => {
      const abs = path.join(config.root, 'public', relPath);
      try {
        const buf = fs.readFileSync(abs);
        return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
      } catch {
        return null;
      }
    };
  })();

  const versionedAppHtml = () => {
    const file = path.join(config.root, 'public', 'app.html');
    try {
      const html = fs.readFileSync(file, 'utf8');
      // Version only local app assets (/css/... and /js/...), never CDN URLs.
      return html.replace(
        /(\/(?:css|js)\/[^"'?]+)(")/g,
        (match, url, quote) => {
          const hash = assetHash(url.slice(1));
          return hash ? `${url}?v=${hash}${quote}` : match;
        }
      );
    } catch {
      return null;
    }
  };

  const sendApp = (req, res) => {
    if (!req.user) return res.redirect('/login');
    res.setHeader('Cache-Control', 'no-store');
    const rendered = versionedAppHtml();
    if (rendered) return res.type('html').send(rendered);
    res.sendFile(path.join(config.root, 'public', 'app.html'));
  };
  app.get('/app', sendApp);
  app.get('/crm', sendApp);
  app.get('/login', (req, res) => {
    if (req.user) return res.redirect('/app');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(config.root, 'public', 'login.html'));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'API endpoint not found.' } });
  });

  app.use((req, res) => {
    if (req.path.startsWith('/q/')) return res.status(404).type('html').send('Not found');
    res
      .status(404)
      .type('html')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found</title>
        <link rel="stylesheet" href="/css/base.css"></head><body class="error-page"><main class="error-card"><span class="error-code">404</span><h1>Page not found</h1><p>That page does not exist. Head back to the site, or open your workspace.</p><a class="btn btn-primary" href="/">Back to eneruopc.in</a> <a class="btn" href="/app">Open the CRM</a></main></body></html>`
      );
  });

  app.use(errorHandler);
  return app;
}

function lanAddresses() {
  const result = [];
  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const entry of interfaces || []) {
      if (entry.family === 'IPv4' && !entry.internal) result.push(entry.address);
    }
  }
  return result;
}

export async function startServer() {
  const connected = await ping();
  if (!connected) {
    console.error('');
    console.error('  Cannot reach PostgreSQL.');
    console.error('  1. Start the database:  npm run db:start');
    console.error('  2. Or set DATABASE_URL in .env to your PostgreSQL server.');
    console.error('');
    process.exitCode = 1;
    return null;
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log('');
    console.log('  Eneru CRM');
    console.log(`  Local:   http://localhost:${config.port}`);
    for (const address of lanAddresses()) {
      console.log(`  Network: http://${address}:${config.port}   (open on phone/tablet)`);
    }
    if (config.appUrl.includes('localhost')) {
      const lan = lanAddresses()[0];
      if (lan) {
        console.log('');
        console.log(`  Tip: quotation links currently use ${config.appUrl}.`);
        console.log(`       To make WhatsApp/email links open on other devices, set`);
        console.log(`       APP_URL=http://${lan}:${config.port} in .env and restart.`);
      }
    }
    console.log('');
    console.log(`  Email: ${config.email.mode} · WhatsApp: ${config.whatsapp.mode}`);
    console.log('  Press Ctrl+C to stop.');
    console.log('');
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} is already in use. Change APP_PORT in .env.`);
    } else {
      console.error('Server error:', error);
    }
    process.exitCode = 1;
  });

  startNotificationWorker();
  startReminderWorker();
  startTeamAlertWorker();
  await deleteExpiredSessions().catch(() => {});
  const cleanup = setInterval(() => deleteExpiredSessions().catch(() => {}), 60 * 60_000);
  cleanup.unref?.();

  const shutdown = async () => {
    console.log('\nShutting down…');
    server.close();
    await closePool().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  startServer().catch(async (error) => {
    console.error('Failed to start:', error);
    await closePool().catch(() => {});
    process.exitCode = 1;
  });
}

export default createApp;
