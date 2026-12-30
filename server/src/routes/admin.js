import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

const canAdmin = requireRole('admin');
router.use(requireAuth);

const str = (v) => (v == null ? '' : String(v).trim());
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------------- audit log (FR-6.3) ---------------- */

router.get('/audit', canAdmin, async (req, res, next) => {
  try {
    const params = [];
    const where = [];

    // Day boundaries are computed in the app's local time and converted to
    // instants, so "today" matches the clinic's wall clock regardless of the
    // database server's timezone.
    if (req.query.from) {
      if (!DATE_RE.test(str(req.query.from))) throw badRequest('from must be YYYY-MM-DD');
      const start = new Date(`${str(req.query.from)}T00:00:00`);
      params.push(start.toISOString());
      where.push(`a.created_at >= $${params.length}::timestamptz`);
    }
    if (req.query.to) {
      if (!DATE_RE.test(str(req.query.to))) throw badRequest('to must be YYYY-MM-DD');
      const end = new Date(`${str(req.query.to)}T00:00:00`);
      end.setDate(end.getDate() + 1);
      params.push(end.toISOString());
      where.push(`a.created_at < $${params.length}::timestamptz`);
    }
    if (req.query.user_id) {
      params.push(Number(req.query.user_id));
      where.push(`a.user_id = $${params.length}`);
    }
    if (req.query.action) {
      params.push(`%${str(req.query.action)}%`);
      where.push(`a.action ILIKE $${params.length}`);
    }
    if (req.query.entity) {
      params.push(str(req.query.entity));
      where.push(`a.entity = $${params.length}`);
    }

    params.push(Math.min(Number(req.query.limit) || 200, 500));
    const { rows } = await query(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.created_at,
              u.full_name AS user_name, u.email AS user_email
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY a.created_at DESC
        LIMIT $${params.length}`,
      params
    );
    res.json({ entries: rows });
  } catch (err) {
    next(err);
  }
});

// distinct actions + users for the filter dropdowns
router.get('/audit/filters', canAdmin, async (req, res, next) => {
  try {
    const [actions, users] = await Promise.all([
      query('SELECT DISTINCT action FROM audit_log ORDER BY action'),
      query('SELECT id, full_name, email FROM users ORDER BY full_name'),
    ]);
    res.json({
      actions: actions.rows.map((r) => r.action),
      users: users.rows,
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- clinic settings (FR-6.2) ---------------- */

const SETTINGS_COLUMNS = 'name, phone, email, address, working_hours, updated_at';

router.get('/settings', async (req, res, next) => {
  try {
    const { rows } = await query(`SELECT ${SETTINGS_COLUMNS} FROM clinic_settings WHERE id = 1`);
    res.json({ settings: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', canAdmin, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const name = str(b.name);
    if (!name) throw badRequest('name is required');

    const { rows } = await query(
      `UPDATE clinic_settings
          SET name = $1, phone = $2, email = $3, address = $4,
              working_hours = $5, updated_at = now()
        WHERE id = 1
        RETURNING ${SETTINGS_COLUMNS}`,
      [
        name,
        str(b.phone) || null,
        str(b.email) || null,
        str(b.address) || null,
        str(b.working_hours) || null,
      ]
    );
    await audit({ userId: req.user.id, action: 'settings_updated', entity: 'settings', entityId: 1 });
    res.json({ settings: rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
