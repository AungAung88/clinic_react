import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { badRequest, unauthorized, forbidden } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  full_name: u.full_name,
  role: u.role,
  is_active: u.is_active,
  version: u.version,
  created_at: u.created_at,
});

function setSessionCookie(res, user, sid) {
  const token = jwt.sign({ sub: user.id, sid }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
  res.cookie('token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: 8 * 60 * 60 * 1000,
  });
}

// Bound per-process login traffic. Deployments with multiple replicas should
// enforce a shared limit at the reverse proxy as well.
const loginWindows = new Map();
const cleanup = setInterval(() => {
  for (const [key, entry] of loginWindows) if (entry.until <= Date.now()) loginWindows.delete(key);
}, 60_000);
cleanup.unref();
function throttleLogin(req, res, next) {
  const key = req.ip;
  const now = Date.now();
  let entry = loginWindows.get(key);
  if (!entry || entry.until <= now) {
    if (loginWindows.size >= 10000 && !entry) return res.status(429).json({ error: 'Try again later' });
    entry = { count: 0, until: now + 60_000 };
    loginWindows.set(key, entry);
  }
  if (++entry.count > (process.env.NODE_ENV === 'test' ? 500 : 20)) {
    res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)));
    return res.status(429).json({ error: 'Try again later' });
  }
  next();
}

router.post('/login', throttleLogin, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!EMAIL_RE.test(email) || !password) throw badRequest('Email and password are required');

    const { rows } = await query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];

    if (!user) {
      await audit({ action: 'login_failed', details: { email } });
      throw unauthorized('Invalid email or password');
    }

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await audit({ userId: user.id, action: 'login_blocked_locked', details: { email } });
      throw forbidden('Account locked after too many failed attempts. Try again later.');
    }

    const passwordOk = await bcrypt.compare(password, user.password_hash);
    if (!passwordOk) {
      const { rows: failures } = await query(
        `UPDATE users SET
           failed_attempts = CASE WHEN locked_until <= now() THEN 1 ELSE failed_attempts + 1 END,
           locked_until = CASE WHEN locked_until > now() THEN locked_until
             WHEN (CASE WHEN locked_until <= now() THEN 1 ELSE failed_attempts + 1 END) >= $2
             THEN now() + ($3 * interval '1 minute') ELSE NULL END
         WHERE id = $1 RETURNING failed_attempts`,
        [user.id, MAX_FAILED_ATTEMPTS, LOCK_MINUTES]
      );
      const attempts = failures[0].failed_attempts;
      await audit({ userId: user.id, action: 'login_failed', details: { email, attempts } });
      throw unauthorized('Invalid email or password');
    }

    if (!user.is_active) {
      await audit({ userId: user.id, action: 'login_blocked_inactive', details: { email } });
      throw forbidden('Account disabled');
    }

    const sid = randomUUID();
    const session = await query(
      `WITH verified AS (
         UPDATE users SET failed_attempts = 0, locked_until = NULL
          WHERE id = $2 AND password_hash = $3 AND is_active
            AND (locked_until IS NULL OR locked_until <= now())
          RETURNING id
       )
       INSERT INTO auth_sessions (id, user_id, expires_at)
       SELECT $1, id, now() + interval '8 hours' FROM verified
        RETURNING id`,
      [sid, user.id, user.password_hash]
    );
    if (!session.rows.length) throw unauthorized('Please sign in again');
    setSessionCookie(res, user, sid);
    await audit({ userId: user.id, action: 'login', details: { email } });
    res.json({ user: publicUser(user) });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await query('DELETE FROM auth_sessions WHERE id = $1', [req.sessionId]);
    res.clearCookie('token', { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
export { publicUser };
