import { Router } from 'express';
import { query, pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, notFound } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

// Receptionists and admins book; the assigned doctor, receptionists and
// admins advance the status workflow (FR-2.6).
const canBook = requireRole('admin', 'receptionist');
const canStatus = requireRole('admin', 'receptionist', 'doctor');

router.use(requireAuth);

// FR-2.6 status workflow
const TRANSITIONS = {
  scheduled: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_consultation', 'cancelled', 'no_show'],
  in_consultation: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const str = (v) => (v == null ? '' : String(v).trim());

const APPOINTMENT_COLUMNS = `
  a.id, a.patient_id, a.doctor_id,
  to_char(a.appointment_date, 'YYYY-MM-DD') AS appointment_date,
  to_char(a.start_time, 'HH24:MI') AS start_time,
  to_char(a.end_time, 'HH24:MI') AS end_time,
  a.reason, a.status, a.is_walk_in, a.version, a.created_at, a.updated_at,
  trim(p.first_name || ' ' || p.last_name) AS patient_name,
  u.full_name AS doctor_name
`;

function parseSlot(date, start, slotMinutes) {
  if (!DATE_RE.test(date)) throw badRequest('appointment_date must be YYYY-MM-DD');
  if (!TIME_RE.test(start)) throw badRequest('start_time must be HH:MM');
  if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 480) {
    throw badRequest('slot_minutes must be between 5 and 480');
  }
  const [h, m] = start.split(':').map(Number);
  const endMinutes = h * 60 + m + slotMinutes;
  if (endMinutes > 24 * 60) throw badRequest('Appointment must end the same day');
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(endMinutes / 60))}:${pad(endMinutes % 60)}`;
}

// FR-2.4: overlapping appointments, out-of-hours, holiday blocks
async function withBookingLock(doctorId, date, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // All bookings for this doctor and day share a transaction-scoped lock.
    await client.query('SELECT pg_advisory_xact_lock($1::int, ($2::date - DATE \'2000-01-01\')::int)', [doctorId, date]);
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function configuredSlot(db, doctorId, date, fallback = 20) {
  const { rows } = await db.query(
    'SELECT slot_minutes FROM doctor_schedules WHERE user_id = $1 AND weekday = EXTRACT(DOW FROM $2::date)',
    [doctorId, date]
  );
  return rows[0]?.slot_minutes ?? fallback;
}

async function findConflicts(db, { doctorId, date, start, end, excludeId = null }) {
  const conflicts = [];

  const overlap = await db.query(
    `SELECT a.id, to_char(a.start_time, 'HH24:MI') AS start_time,
            to_char(a.end_time, 'HH24:MI') AS end_time, a.status
       FROM appointments a
      WHERE a.doctor_id = $1 AND a.appointment_date = $2::date
        AND a.status <> 'cancelled'
        AND a.start_time < $3::time AND a.end_time > $4::time
        AND ($5::int IS NULL OR a.id <> $5)`,
    [doctorId, date, end, start, excludeId]
  );
  for (const row of overlap.rows) {
    conflicts.push({
      type: 'double_booking',
      message: `Doctor already booked ${row.start_time}–${row.end_time} (${row.status})`,
    });
  }

  const schedule = await db.query(
    `SELECT to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time
       FROM doctor_schedules
      WHERE user_id = $1 AND weekday = EXTRACT(DOW FROM $2::date)`,
    [doctorId, date]
  );
  if (schedule.rows.length === 0) {
    conflicts.push({
      type: 'no_schedule',
      message: 'Doctor has no working hours configured for this day',
    });
  } else {
    const s = schedule.rows[0];
    if (start < s.start_time || end > s.end_time) {
      conflicts.push({
        type: 'out_of_hours',
        message: `Outside working hours (${s.start_time}–${s.end_time})`,
      });
    }
  }

  const block = await db.query(
    `SELECT reason, to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time
       FROM schedule_blocks
      WHERE user_id = $1 AND block_date = $2::date
        AND (start_time IS NULL
             OR (start_time < $3::time AND end_time > $4::time))
      LIMIT 1`,
    [doctorId, date, end, start]
  );
  if (block.rows.length > 0) {
    const b = block.rows[0];
    conflicts.push({
      type: 'blocked',
      message: b.start_time
        ? `Doctor blocked ${b.start_time}–${b.end_time}${b.reason ? ` (${b.reason})` : ''}`
        : `Doctor is off this day${b.reason ? ` (${b.reason})` : ''}`,
    });
  }

  return conflicts;
}

async function getDoctor(doctorId) {
  const { rows } = await query(
    "SELECT id, full_name FROM users WHERE id = $1 AND role = 'doctor' AND is_active",
    [doctorId]
  );
  return rows[0] || null;
}

async function getPatient(patientId) {
  const { rows } = await query(
    'SELECT id, first_name, last_name FROM patients WHERE id = $1 AND is_deleted = FALSE',
    [patientId]
  );
  return rows[0] || null;
}

// List appointments for a date range (FR-2.2 data source)
router.get('/', async (req, res, next) => {
  try {
    const from = str(req.query.from);
    const to = str(req.query.to) || from;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      throw badRequest('from and to must be YYYY-MM-DD');
    }

    const params = [from, to];
    let where = 'a.appointment_date BETWEEN $1::date AND $2::date';
    if (req.user.role === 'doctor') {
      params.push(req.user.id);
      where += ` AND a.doctor_id = $${params.length}`;
    }
    if (req.query.doctor_id) {
      params.push(Number(req.query.doctor_id));
      where += ` AND a.doctor_id = $${params.length}`;
    }
    if (req.query.patient_id) {
      params.push(Number(req.query.patient_id));
      where += ` AND a.patient_id = $${params.length}`;
    }

    const { rows } = await query(
      `SELECT ${APPOINTMENT_COLUMNS}
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN users u ON u.id = a.doctor_id
        WHERE ${where}
        ORDER BY a.appointment_date, a.start_time`,
      params
    );
    res.json({ appointments: rows });
  } catch (err) {
    next(err);
  }
});

// Create (FR-2.1, FR-2.4, FR-2.5) — walk-ins set is_walk_in=true
router.post('/', canBook, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const patientId = Number(b.patient_id);
    const doctorId = Number(b.doctor_id);
    const date = str(b.appointment_date);
    const start = str(b.start_time);
    const reason = str(b.reason);

    if (!Number.isInteger(patientId)) throw badRequest('patient_id is required');
    if (!Number.isInteger(doctorId)) throw badRequest('doctor_id is required');

    const patient = await getPatient(patientId);
    if (!patient) throw notFound('Patient not found');
    const doctor = await getDoctor(doctorId);
    if (!doctor) throw notFound('Active doctor not found');

    parseSlot(date, start, 20);

    const result = await withBookingLock(doctorId, date, async (client) => {
      const slotMinutes = await configuredSlot(client, doctorId, date);
      const end = parseSlot(date, start, slotMinutes);
      const conflicts = await findConflicts(client, { doctorId, date, start, end });
      if (conflicts.length > 0 && !b.force) {
        return { conflicts };
      }

      const { rows } = await client.query(
        `INSERT INTO appointments
           (patient_id, doctor_id, appointment_date, start_time, end_time,
            reason, is_walk_in, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          patientId,
          doctorId,
          date,
          start,
          end,
          reason || null,
          Boolean(b.is_walk_in),
          req.user.id,
        ]
      );
      return { id: rows[0].id, conflicts };
    });
    if (!result.id) return res.status(409).json({ error: 'Scheduling conflict', conflicts: result.conflicts });
    const { id, conflicts } = result;

    // FR-2.7 reminder stub: real delivery (SMS/e-mail) arrives in a later phase
    await audit({
      userId: req.user.id,
      action: 'reminder_scheduled',
      entity: 'appointment',
      entityId: id,
      details: { remind_at: `${date} ${start}`, channel: 'stub' },
    });
    await audit({
      userId: req.user.id,
      action: 'appointment_created',
      entity: 'appointment',
      entityId: id,
      details: {
        patient: `${patient.first_name} ${patient.last_name}`,
        doctor: doctor.full_name,
        date,
        start,
        forced: conflicts.length > 0,
        walk_in: Boolean(b.is_walk_in),
      },
    });

    const created = await query(
      `SELECT ${APPOINTMENT_COLUMNS}
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN users u ON u.id = a.doctor_id
        WHERE a.id = $1`,
      [id]
    );
    res.status(201).json({ appointment: created.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Reschedule / edit (FR-2.1) — optimistic concurrency via `version`
router.patch('/:id', canBook, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid appointment id');
    const b = req.body ?? {};
    if (!Number.isInteger(b.version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }

    const existing = await query(
      `SELECT status, doctor_id, reason,
              to_char(appointment_date, 'YYYY-MM-DD') AS appointment_date,
              to_char(start_time, 'HH24:MI') AS start_time,
              (EXTRACT(EPOCH FROM (end_time - start_time)) / 60)::int AS slot_minutes
         FROM appointments WHERE id = $1`,
      [id]
    );
    if (existing.rows.length === 0) throw notFound('Appointment not found');
    const current = existing.rows[0];
    if (['completed', 'cancelled', 'no_show'].includes(current.status)) {
      throw badRequest('Cannot reschedule a terminal appointment');
    }

    const date = b.appointment_date !== undefined ? str(b.appointment_date) : null;
    const start = b.start_time !== undefined ? str(b.start_time) : null;
    const doctorId = b.doctor_id !== undefined ? Number(b.doctor_id) : null;

    const newDate = date ?? current.appointment_date;
    const newStart = start ?? current.start_time;
    const newDoctor = doctorId ?? current.doctor_id;

    if (b.doctor_id !== undefined) {
      const doctor = await getDoctor(doctorId);
      if (!doctor) throw badRequest('doctor_id must be an active doctor');
    }

    parseSlot(newDate, newStart, 20);

    const result = await withBookingLock(newDoctor, newDate, async (client) => {
      const slotMinutes = await configuredSlot(client, newDoctor, newDate, current.slot_minutes);
      const newEnd = parseSlot(newDate, newStart, slotMinutes);
      const conflicts = await findConflicts(client, {
        doctorId: newDoctor,
        date: newDate,
        start: newStart,
        end: newEnd,
        excludeId: id,
      });
      if (conflicts.length > 0 && !b.force) {
        return { conflicts };
      }

      const { rows } = await client.query(
        `UPDATE appointments
            SET appointment_date = $1, start_time = $2, end_time = $3,
                doctor_id = $4, reason = $5,
                version = version + 1, updated_at = now()
          WHERE id = $6 AND version = $7 AND status NOT IN ('completed', 'cancelled', 'no_show')
          RETURNING id`,
        [
          newDate,
          newStart,
          newEnd,
          newDoctor,
          b.reason !== undefined ? str(b.reason) || null : current.reason,
          id,
          b.version,
        ]
      );
      return { rows };
    });
    if (result.conflicts) return res.status(409).json({ error: 'Scheduling conflict', conflicts: result.conflicts });
    const { rows } = result;
    if (rows.length === 0) {
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }

    await audit({
      userId: req.user.id,
      action: 'appointment_rescheduled',
      entity: 'appointment',
      entityId: id,
      details: { date: newDate, start: newStart, forced: conflicts.length > 0 },
    });

    const updated = await query(
      `SELECT ${APPOINTMENT_COLUMNS}
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN users u ON u.id = a.doctor_id
        WHERE a.id = $1`,
      [id]
    );
    res.json({ appointment: updated.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Status workflow (FR-2.6): scheduled → checked_in → in_consultation → completed
router.post('/:id/status', canStatus, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid appointment id');
    const status = str(req.body?.status);
    const version = req.body?.version;
    if (!Number.isInteger(version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }

    const existing = await query(
      'SELECT id, doctor_id, status FROM appointments WHERE id = $1',
      [id]
    );
    if (existing.rows.length === 0) throw notFound('Appointment not found');
    const current = existing.rows[0];

    if (!(status in TRANSITIONS)) throw badRequest(`Unknown status: ${status}`);
    if (!TRANSITIONS[current.status].includes(status)) {
      throw badRequest(
        `Cannot move from "${current.status}" to "${status}" ` +
          `(allowed: ${TRANSITIONS[current.status].join(', ') || 'none'})`
      );
    }
    // Only the assigned doctor (or receptionist/admin) may drive the workflow
    if (
      req.user.role === 'doctor' &&
      current.doctor_id !== req.user.id
    ) {
      return res.status(403).json({ error: 'Not your appointment' });
    }

    const { rows } = await query(
      `UPDATE appointments
          SET status = $1, version = version + 1, updated_at = now()
        WHERE id = $2 AND version = $3
        RETURNING id`,
      [status, id, version]
    );
    if (rows.length === 0) {
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }

    await audit({
      userId: req.user.id,
      action: 'appointment_status',
      entity: 'appointment',
      entityId: id,
      details: { from: current.status, to: status },
    });
    res.json({ ok: true, status });
  } catch (err) {
    next(err);
  }
});

export default router;
