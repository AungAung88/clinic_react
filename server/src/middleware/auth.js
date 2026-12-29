import jwt from 'jsonwebtoken';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { unauthorized, forbidden } from './errors.js';

// Loads the user from the DB on every request so that deactivating an
// account or changing a role takes effect immediately, not at token expiry.
export async function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.token;
    if (!token) throw unauthorized();

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw unauthorized('Invalid or expired session');
    }

    const { rows } = await query(
      'SELECT id, email, full_name, role, is_active, version FROM users WHERE id = $1',
      [payload.sub]
    );
    const user = rows[0];
    if (!user) throw unauthorized();
    if (!user.is_active) throw forbidden('Account disabled');

    req.user = user;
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
