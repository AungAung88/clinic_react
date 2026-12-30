import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, notFound } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

const adminOnly = requireRole('admin');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const str = (v) => (v == null ? '' : String(v).trim());

router.use(requireAuth);

// Active doctors (used by booking UI)
router.get('/doctors', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, full_name FROM users
        WHERE role = 'doctor' AND is_active
        ORDER BY full_name`
    );
    res.json({ doctors: rows });
  } catch (err) {
    next(err);
  }
});

// Working hours for all doctors + blocks in an optional date range (FR-2.3)
router.get('/', async (req, res, next) => {
  try {
    const doctor = req.user.role === 'doctor' ? req.user.id : null;
    const schedules = await query(
      `SELECT s.id, s.user_id, s.weekday,
              to_char(s.start_time, 'HH24:MI') AS start_time,
              to_char(s.end_time, 'HH24:MI') AS end_time,
              s.slot_minutes, u.full_name AS doctor_name
         FROM doctor_schedules s
         JOIN users u ON u.id = s.user_id
        WHERE ($1::int IS NULL OR s.user_id = $1)
        ORDER BY u.full_name, s.weekday`, [doctor]
    );

    const params = [doctor];
    let blockWhere = '($1::int IS NULL OR b.user_id = $1)';
    if (req.query.from && DATE_RE.test(str(req.query.from))) {
      params.push(str(req.query.from));
      blockWhere += ` AND b.block_date >= $${params.length}::date`;
    }
    if (req.query.to && DATE_RE.test(str(req.query.to))) {
      params.push(str(req.query.to));
      blockWhere += ` AND b.block_date <= $${params.length}::date`;
    }
    const blocks = await query(
      `SELECT b.id, b.user_id,
              to_char(b.block_date, 'YYYY-MM-DD') AS block_date,
              to_char(b.start_time, 'HH24:MI') AS start_time,
              to_char(b.end_time, 'HH24:MI') AS end_time,
              b.reason, u.full_name AS doctor_name
         FROM schedule_blocks b
         JOIN users u ON u.id = b.user_id
        WHERE ${blockWhere}
        ORDER BY b.block_date`,
      params
    );

    res.json({ schedules: schedules.rows, blocks: blocks.rows });
  } catch (err) {
    next(err);
  }
});

// Upsert a weekday schedule (admin, FR-2.3)
router.put('/', adminOnly, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const userId = Number(b.user_id);
    const weekday = Number(b.weekday);
    const start = str(b.start_time);
    const end = str(b.end_time);
    const slotMinutes = Number(b.slot_minutes) || 20;

    if (!Number.isInteger(userId)) throw badRequest('user_id is required');
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw badRequest('weekday must be 0 (Sunday) to 6 (Saturday)');
    }
    if (!TIME_RE.test(start) || !TIME_RE.test(end) || start >= end) {
      throw badRequest('start_time and end_time must be valid times with start < end');
    }
    if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 240) {
      throw badRequest('slot_minutes must be between 5 and 240');
    }

    const doctor = await query(
      "SELECT id FROM users WHERE id = $1 AND role = 'doctor'",
      [userId]
    );
    if (doctor.rows.length === 0) throw badRequest('user_id must be a doctor');

    const { rows } = await query(
      `INSERT INTO doctor_schedules (user_id, weekday, start_time, end_time, slot_minutes)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, weekday) DO UPDATE
         SET start_time = EXCLUDED.start_time,
             end_time = EXCLUDED.end_time,
             slot_minutes = EXCLUDED.slot_minutes
       RETURNING id, user_id, weekday,
                 to_char(start_time, 'HH24:MI') AS start_time,
                 to_char(end_time, 'HH24:MI') AS end_time, slot_minutes`,
      [userId, weekday, start, end, slotMinutes]
    );

    await audit({
      userId: req.user.id,
      action: 'schedule_saved',
      entity: 'schedule',
      entityId: rows[0].id,
      details: { user_id: userId, weekday, start, end, slot_minutes: slotMinutes },
    });
    res.json({ schedule: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Delete a weekday schedule (admin)
router.delete('/:id', adminOnly, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid schedule id');
    const { rows } = await query(
      'DELETE FROM doctor_schedules WHERE id = $1 RETURNING id',
      [id]
    );
    if (rows.length === 0) throw notFound('Schedule not found');
    await audit({ userId: req.user.id, action: 'schedule_deleted', entity: 'schedule', entityId: id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Block a date / time range — holiday or time off (admin, FR-2.3)
router.post('/blocks', adminOnly, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const userId = Number(b.user_id);
    const date = str(b.block_date);
    const start = b.start_time ? str(b.start_time) : null;
    const end = b.end_time ? str(b.end_time) : null;
    const reason = str(b.reason);

    if (!Number.isInteger(userId)) throw badRequest('user_id is required');
    if (!DATE_RE.test(date)) throw badRequest('block_date must be YYYY-MM-DD');
    if ((start && !end) || (!start && end)) {
      throw badRequest('Provide both start_time and end_time, or neither for a full day');
    }
    if (start && (!TIME_RE.test(start) || !TIME_RE.test(end) || start >= end)) {
      throw badRequest('Invalid block times');
    }

    const doctor = await query(
      "SELECT id FROM users WHERE id = $1 AND role = 'doctor'",
      [userId]
    );
    if (doctor.rows.length === 0) throw badRequest('user_id must be a doctor');

    const { rows } = await query(
      `INSERT INTO schedule_blocks (user_id, block_date, start_time, end_time, reason)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id,
                 to_char(block_date, 'YYYY-MM-DD') AS block_date,
                 to_char(start_time, 'HH24:MI') AS start_time,
                 to_char(end_time, 'HH24:MI') AS end_time, reason`,
      [userId, date, start, end, reason || null]
    );

    await audit({
      userId: req.user.id,
      action: 'schedule_block_added',
      entity: 'schedule_block',
      entityId: rows[0].id,
      details: { user_id: userId, date, reason },
    });
    res.status(201).json({ block: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/blocks/:id', adminOnly, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid block id');
    const { rows } = await query(
      'DELETE FROM schedule_blocks WHERE id = $1 RETURNING id',
      [id]
    );
    if (rows.length === 0) throw notFound('Block not found');
    await audit({
      userId: req.user.id,
      action: 'schedule_block_removed',
      entity: 'schedule_block',
      entityId: id,
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
