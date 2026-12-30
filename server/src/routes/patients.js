import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, notFound } from '../middleware/errors.js';
import { patientScope } from '../util/access.js';
import { audit } from '../util/audit.js';

const router = Router();

const GENDERS = ['female', 'male', 'other', 'unspecified'];
const FLAG_TYPES = ['allergy', 'vip', 'outstanding_balance', 'other'];
const canWrite = requireRole('admin', 'receptionist');

// Roles: every authenticated user can view patients; registration and
// edits are for receptionists and admins; soft-delete is admin-only.
router.use(requireAuth);

const PATIENT_COLUMNS = `
  id, first_name, last_name, date_of_birth::text AS date_of_birth, gender,
  phone, email, address, emergency_contact_name, emergency_contact_phone,
  national_id, insurance_number, father_name, book_number, notes, is_deleted, version, created_at, updated_at
`;

const FLAGS_JSON = `
  COALESCE(
    json_agg(
      json_build_object('id', f.id, 'flag_type', f.flag_type, 'label', f.label)
      ORDER BY f.id
    ) FILTER (WHERE f.id IS NOT NULL),
    '[]'
  ) AS flags
`;

const str = (v) => (v == null ? '' : String(v).trim());

function validatePatientBody(b, { partial = false } = {}) {
  const out = {};

  if (!partial || b.first_name !== undefined) {
    out.first_name = str(b.first_name);
    if (!out.first_name) throw badRequest('First name is required');
  }
  if (!partial || b.last_name !== undefined) {
    out.last_name = str(b.last_name);
    if (!out.last_name) throw badRequest('Last name is required');
  }
  if (!partial || b.date_of_birth !== undefined) {
    const dob = str(b.date_of_birth);
    const today = new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob)) || dob > today) {
      throw badRequest('A valid date of birth in the past is required');
    }
    out.date_of_birth = dob;
  }
  if (!partial || b.gender !== undefined) {
    const gender = str(b.gender) || 'unspecified';
    if (!GENDERS.includes(gender)) {
      throw badRequest(`Gender must be one of: ${GENDERS.join(', ')}`);
    }
    out.gender = gender;
  }

  const optionalText = [
    'phone',
    'email',
    'address',
    'emergency_contact_name',
    'emergency_contact_phone',
    'national_id',
    'insurance_number',
    'father_name',
    'book_number',
    'notes',
  ];
  for (const field of optionalText) {
    if (!partial || b[field] !== undefined) out[field] = str(b[field]);
  }

  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) {
    throw badRequest('A valid email address is required');
  }
  return out;
}

// FR-1.5: warn about possible duplicates on (name + DOB), (name + phone)
// or (phone + DOB). The client may override with force=true.
async function findDuplicates({ first_name, last_name, date_of_birth, phone, father_name }) {
  const { rows } = await query(
    `SELECT id, first_name, last_name, date_of_birth::text AS date_of_birth, phone
       FROM patients
      WHERE is_deleted = FALSE
        AND (
          (lower(first_name) = lower($1) AND lower(last_name) = lower($2)
             AND date_of_birth = $3::date)
          OR ($4 <> '' AND phone = $4
              AND lower(first_name) = lower($1) AND lower(last_name) = lower($2))
          OR ($4 <> '' AND phone = $4 AND date_of_birth = $3::date)
          OR ($5 <> '' AND $4 <> '' AND lower(father_name) = lower($5)
              AND lower(first_name) = lower($1) AND lower(last_name) = lower($2) AND phone = $4)
        )
      LIMIT 5`,
    [first_name, last_name, date_of_birth, phone || '', father_name || '']
  );
  return rows;
}

// Search patients by name, phone or ID (FR-1.2)
router.get('/', async (req, res, next) => {
  try {
    const q = str(req.query.q);
    const params = [];
    let where = 'p.is_deleted = FALSE';
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      where += ` AND (
        lower(p.first_name || ' ' || p.last_name) LIKE ${p}
        OR lower(p.last_name || ' ' || p.first_name) LIKE ${p}
        OR p.phone LIKE ${p}
        OR p.national_id LIKE ${p}
        OR p.insurance_number LIKE ${p}
        OR lower(p.book_number) LIKE ${p}
      )`;
    }
    where += ` AND ${patientScope(req.user, 'p', params)}`;
    params.push(100);

    const { rows } = await query(
      `SELECT p.id, p.first_name, p.last_name,
              p.date_of_birth::text AS date_of_birth, p.gender, p.phone,
              p.national_id, p.insurance_number, p.father_name, p.book_number, p.version, p.created_at,
              ${FLAGS_JSON}
         FROM patients p
         LEFT JOIN patient_flags f ON f.patient_id = p.id
        WHERE ${where}
        GROUP BY p.id
        ORDER BY p.last_name, p.first_name
        LIMIT $${params.length}`,
      params
    );
    await audit({ userId: req.user.id, action: 'patients_searched', entity: 'patient' });
    res.json({ patients: rows });
  } catch (err) {
    next(err);
  }
});

// Get one patient with flags (FR-1.1, FR-1.4)
router.get('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid patient id');

    const params = [id];
    const scope = patientScope(req.user, 'p', params);
    const { rows } = await query(
      `SELECT p.*, ${FLAGS_JSON}
         FROM patients p
         LEFT JOIN patient_flags f ON f.patient_id = p.id
        WHERE p.id = $1 AND p.is_deleted = FALSE AND ${scope}
        GROUP BY p.id`,
      params
    );
    if (rows.length === 0) throw notFound('Patient not found');
    await audit({ userId: req.user.id, action: 'patient_viewed', entity: 'patient', entityId: id });
    res.json({ patient: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Register a patient (FR-1.1, FR-1.5, FR-1.4)
router.post('/', canWrite, async (req, res, next) => {
  try {
    const body = validatePatientBody(req.body ?? {});

    const duplicates = await findDuplicates(body);
    if (duplicates.length > 0 && !req.body.force) {
      return res.status(409).json({
        error: 'Possible duplicate patient found',
        duplicates,
      });
    }

    const { rows } = await query(
      `INSERT INTO patients
         (first_name, last_name, date_of_birth, gender, phone, email, address,
          emergency_contact_name, emergency_contact_phone, national_id,
          insurance_number, notes, father_name, book_number)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING ${PATIENT_COLUMNS}`,
      [
        body.first_name,
        body.last_name,
        body.date_of_birth,
        body.gender,
        body.phone,
        body.email,
        body.address,
        body.emergency_contact_name,
        body.emergency_contact_phone,
        body.national_id,
        body.insurance_number,
        body.notes,
        body.father_name || null,
        body.book_number || null,
      ]
    );
    const patient = { ...rows[0], flags: [] };

    await audit({
      userId: req.user.id,
      action: 'patient_created',
      entity: 'patient',
      entityId: patient.id,
      details: {
        name: `${patient.first_name} ${patient.last_name}`,
        forced: duplicates.length > 0,
      },
    });
    res.status(201).json({ patient });
  } catch (err) {
    next(err);
  }
});

// Edit demographics (FR-1.2) — optimistic concurrency via `version`
router.patch('/:id', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid patient id');

    const { version } = req.body ?? {};
    if (!Number.isInteger(version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }

    const body = validatePatientBody(req.body, { partial: true });
    const keys = Object.keys(body);
    if (keys.length === 0) throw badRequest('No changes supplied');

    const sets = [];
    const params = [];
    for (const key of keys) {
      params.push(body[key]);
      sets.push(`${key} = $${params.length}`);
    }
    params.push(id, version);

    const { rows } = await query(
      `UPDATE patients
         SET ${sets.join(', ')}, version = version + 1, updated_at = now()
       WHERE id = $${params.length - 1} AND version = $${params.length}
           AND is_deleted = FALSE
       RETURNING ${PATIENT_COLUMNS}`,
      params
    );
    if (rows.length === 0) {
      const exists = await query(
        'SELECT id FROM patients WHERE id = $1 AND is_deleted = FALSE',
        [id]
      );
      if (exists.rows.length === 0) throw notFound('Patient not found');
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }

    await audit({
      userId: req.user.id,
      action: 'patient_updated',
      entity: 'patient',
      entityId: id,
      details: { fields: keys },
    });
    res.json({ patient: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Soft-delete (FR-1.6) — Administrator only
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid patient id');

    const { rows } = await query(
      `UPDATE patients
         SET is_deleted = TRUE, version = version + 1, updated_at = now()
       WHERE id = $1 AND is_deleted = FALSE
       RETURNING id, first_name, last_name`,
      [id]
    );
    if (rows.length === 0) throw notFound('Patient not found');

    await audit({
      userId: req.user.id,
      action: 'patient_deleted',
      entity: 'patient',
      entityId: id,
      details: { name: `${rows[0].first_name} ${rows[0].last_name}` },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Add a flag (FR-1.4)
router.post('/:id/flags', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid patient id');

    const flagType = str(req.body?.flag_type);
    const label = str(req.body?.label);
    if (!FLAG_TYPES.includes(flagType)) {
      throw badRequest(`Flag type must be one of: ${FLAG_TYPES.join(', ')}`);
    }
    if (!label) throw badRequest('Flag label is required');

    const patient = await query(
      'SELECT id FROM patients WHERE id = $1 AND is_deleted = FALSE',
      [id]
    );
    if (patient.rows.length === 0) throw notFound('Patient not found');

    const { rows } = await query(
      `INSERT INTO patient_flags (patient_id, flag_type, label, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING id, flag_type, label`,
      [id, flagType, label, req.user.id]
    );

    await audit({
      userId: req.user.id,
      action: 'flag_added',
      entity: 'patient',
      entityId: id,
      details: { flag_type: flagType, label },
    });
    res.status(201).json({ flag: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Remove a flag (FR-1.4)
router.delete('/:id/flags/:flagId', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const flagId = Number(req.params.flagId);
    if (!Number.isInteger(id) || !Number.isInteger(flagId)) {
      throw badRequest('Invalid id');
    }

    const { rows } = await query(
      'DELETE FROM patient_flags WHERE id = $1 AND patient_id = $2 RETURNING id',
      [flagId, id]
    );
    if (rows.length === 0) throw notFound('Flag not found');

    await audit({
      userId: req.user.id,
      action: 'flag_removed',
      entity: 'patient',
      entityId: id,
      details: { flag_id: flagId },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
