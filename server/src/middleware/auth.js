import jwt from 'jsonwebtoken';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { unauthorized, forbidden } from './errors.js';

export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.token;
    if (!token) throw unauthorized();
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      throw unauthorized('Invalid or expired session');
    }
    if (!payload.sid || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.sid)) {
      throw unauthorized('Invalid or expired session');
    }
    const { rows } = await query(
      `UPDATE auth_sessions s SET last_seen_at = now()
         FROM users u
        WHERE s.id = $1 AND s.user_id = $2 AND u.id = s.user_id AND u.is_active
          AND s.expires_at > now()
          AND s.last_seen_at > now() - ($3 * interval '1 minute')
        RETURNING u.id, u.email, u.full_name, u.role, u.is_active, u.version`,
      [payload.sid, payload.sub, config.idleMinutes]
    );
    if (!rows[0]) throw unauthorized('Invalid or expired session');
    req.user = rows[0];
    req.sessionId = payload.sid;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
