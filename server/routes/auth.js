import express from 'express';
import { query, queryOne } from '../db.js';
import { hashPassword, verifyPassword, deleteSession, countUsers } from '../lib/auth.js';
import { asyncRoute, unauthorized, conflict, badRequest } from '../lib/http.js';
import { parse, loginSchema, signupSchema, passwordChangeSchema, profileUpdateSchema } from '../lib/validation.js';
import { requireAuth, establishSession, clearSessionCookies } from '../lib/middleware.js';
import { getSettings } from '../lib/settings.js';
import { logActivity } from '../lib/activity.js';
import config from '../config.js';

const router = express.Router();

router.get(
  '/session',
  asyncRoute(async (req, res) => {
    const users = await countUsers();
    if (!req.user) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json({ authenticated: false, needsSetup: users === 0 });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ authenticated: true, user: req.user });
  })
);

router.post(
  '/setup',
  asyncRoute(async (req, res) => {
    const users = await countUsers();
    if (users > 0) throw conflict('This CRM is already set up. Please sign in.');
    const data = parse(signupSchema, req.body);
    const passwordHash = await hashPassword(data.password);
    const user = await queryOne(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'admin')
       RETURNING id, name, email, role`,
      [data.name, data.email, passwordHash]
    );
    await establishSession(req, res, user.id);
    await logActivity({
      actorId: user.id,
      action: 'auth.setup',
      message: `${user.name} created the admin account.`
    });
    res.status(201).json({ user });
  })
);

router.post(
  '/login',
  asyncRoute(async (req, res) => {
    const data = parse(loginSchema, req.body);
    const user = await queryOne(
      `SELECT id, name, email, role, password_hash, is_active FROM users WHERE lower(email) = lower($1)`,
      [data.email]
    );
    const valid = user ? await verifyPassword(data.password, user.password_hash) : false;
    if (!user || !user.is_active || !valid) {
      throw unauthorized('Email or password is incorrect.');
    }
    await establishSession(req, res, user.id);
    await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    await logActivity({
      actorId: user.id,
      action: 'auth.login',
      message: `${user.name} signed in.`
    });
    res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  })
);

router.post(
  '/logout',
  asyncRoute(async (req, res) => {
    if (req.auth?.sessionId) await deleteSession(req.auth.sessionId);
    clearSessionCookies(res, req);
    res.json({ ok: true });
  })
);

router.post(
  '/password',
  requireAuth,
  asyncRoute(async (req, res) => {
    const data = parse(passwordChangeSchema, req.body);
    const row = await queryOne('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const valid = row ? await verifyPassword(data.current_password, row.password_hash) : false;
    if (!valid) throw badRequest('Your current password is incorrect.');
    const passwordHash = await hashPassword(data.new_password);
    await query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, passwordHash]);
    await query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [req.user.id, req.auth.sessionId]);
    await logActivity({
      actorId: req.user.id,
      action: 'auth.password',
      message: `${req.user.name} changed their password.`
    });
    res.json({ ok: true });
  })
);

router.patch(
  '/profile',
  requireAuth,
  asyncRoute(async (req, res) => {
    const data = parse(profileUpdateSchema, req.body);
    if (data.email) {
      const existing = await queryOne('SELECT id FROM users WHERE lower(email) = lower($1) AND id <> $2', [
        data.email,
        req.user.id
      ]);
      if (existing) throw conflict('Another account already uses this email address.');
    }
    const user = await queryOne(
      `UPDATE users SET
         name = COALESCE($2, name),
         email = COALESCE($3, email)
       WHERE id = $1
       RETURNING id, name, email, role`,
      [req.user.id, data.name ?? null, data.email ?? null]
    );
    res.json({ user });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncRoute(async (req, res) => {
    const settings = await getSettings();
    res.json({
      user: req.user,
      providers: {
        email: config.email.mode,
        whatsapp: config.whatsapp.mode
      },
      business: settings.business
    });
  })
);

export default router;
