import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, conflict, notFound } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

const ROLES = ['admin', 'receptionist', 'doctor'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

const PUBLIC_COLUMNS =
  'id, email, full_name, role, is_active, version, created_at, updated_at';

router.use(requireAuth);

// List users (admin)
router.get('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT ${PUBLIC_COLUMNS} FROM users ORDER BY created_at ASC`
    );
    res.json({ users: rows });
  } catch (err) {
    next(err);
  }
});

// Create user (admin)
router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const fullName = String(req.body?.full_name || '').trim();
    const role = String(req.body?.role || '');

    if (!EMAIL_RE.test(email)) throw badRequest('A valid email is required');
    if (!fullName) throw badRequest('Full name is required');
    if (!ROLES.includes(role)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}`);
    if (password.length < MIN_PASSWORD) {
      throw badRequest(`Password must be at least ${MIN_PASSWORD} characters`);
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING ${PUBLIC_COLUMNS}`,
      [email, passwordHash, fullName, role]
    );
    const user = rows[0];
    await audit({
      userId: req.user.id,
      action: 'user_created',
      entity: 'user',
      entityId: user.id,
      details: { email, role },
    });
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

// Update user (admin) — optimistic concurrency via `version`
router.patch('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid user id');

    const { full_name, role, is_active, version } = req.body ?? {};
    if (!Number.isInteger(version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }

    const isSelf = id === req.user.id;
    if (isSelf && (role !== undefined || is_active === false)) {
      throw badRequest('You cannot change your own role or deactivate your own account');
    }

    const sets = [];
    const params = [];
    const push = (col, val) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (full_name !== undefined) {
      const name = String(full_name).trim();
      if (!name) throw badRequest('Full name cannot be empty');
      push('full_name', name);
    }
    if (role !== undefined) {
      if (!ROLES.includes(role)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}`);
      push('role', role);
    }
    if (is_active !== undefined) push('is_active', Boolean(is_active));
    if (sets.length === 0) throw badRequest('No changes supplied');

    params.push(id, version);
    const { rows } = await query(
      `UPDATE users
         SET ${sets.join(', ')}, version = version + 1, updated_at = now()
       WHERE id = $${params.length - 1} AND version = $${params.length}
       RETURNING ${PUBLIC_COLUMNS}`,
      params
    );
    if (rows.length === 0) {
      const exists = await query('SELECT id FROM users WHERE id = $1', [id]);
      if (exists.rows.length === 0) throw notFound('User not found');
      throw conflict('This record was changed by someone else. Refresh and try again.');
    }

    await audit({
      userId: req.user.id,
      action: 'user_updated',
      entity: 'user',
      entityId: id,
      details: { full_name, role, is_active },
    });
    res.json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Reset password (admin)
router.post('/:id/reset-password', requireRole('admin'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid user id');
    const password = String(req.body?.password || '');
    if (password.length < MIN_PASSWORD) {
      throw badRequest(`Password must be at least ${MIN_PASSWORD} characters`);
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `UPDATE users
         SET password_hash = $1, failed_attempts = 0, locked_until = NULL,
             version = version + 1, updated_at = now()
       WHERE id = $2
       RETURNING ${PUBLIC_COLUMNS}`,
      [passwordHash, id]
    );
    if (rows.length === 0) throw notFound('User not found');

    await audit({
      userId: req.user.id,
      action: 'password_reset',
      entity: 'user',
      entityId: id,
    });
    res.json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
