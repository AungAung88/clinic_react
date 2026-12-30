import { Router } from 'express';
import path from 'node:path';
import { mkdirSync, existsSync } from 'node:fs';
import { writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import PDFDocument from 'pdfkit';
import { query, pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../middleware/errors.js';
import { audit } from '../util/audit.js';
import { patientScope } from '../util/access.js';

const router = Router();

// Doctors and admins write clinical records; everyone authenticated may read.
const canWrite = requireRole('admin', 'doctor');

router.use(requireAuth, canWrite);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v) => (v == null ? '' : String(v).trim());

/* ---------------- file uploads for test results (FR-3.3) ---------------- */

const UPLOAD_DIR = path.resolve('uploads');
if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_TYPES.has(file.mimetype)) return cb(null, true);
    cb(badRequest('Unsupported file type (PDF, image, Word, text or CSV only)'));
  },
});

function validAttachment(file) {
  const b = file.buffer;
  const starts = (hex) => b.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
  switch (file.mimetype) {
    case 'application/pdf': return starts('255044462d');
    case 'image/png': return starts('89504e470d0a1a0a');
    case 'image/jpeg': return starts('ffd8ff');
    case 'image/webp': return b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
    case 'application/msword': return starts('d0cf11e0a1b11ae1');
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return starts('504b0304') && b.includes(Buffer.from('word/'));
    case 'text/plain':
    case 'text/csv': return !b.includes(0) && Buffer.from(b.toString('utf8')).equals(b);
    default: return false;
  }
}

async function authorizeResult(req, res, next) {
  try {
    const visit = await getVisit(Number(req.params.id));
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');
    const { rows } = await query('SELECT id, attachment_path FROM test_orders WHERE id = $1 AND visit_id = $2',
      [Number(req.params.testId), visit.id]);
    if (!rows.length) throw notFound('Test order not found');
    req.previousAttachment = rows[0].attachment_path;
    next();
  } catch (err) { next(err); }
}

/* ---------------- helpers ---------------- */

const VISIT_COLUMNS = `
  v.id, v.patient_id, v.doctor_id, v.appointment_id,
  to_char(v.visit_date, 'YYYY-MM-DD') AS visit_date,
  v.chief_complaint, v.symptoms, v.diagnosis, v.vitals, v.notes,
  v.version, v.created_at, v.updated_at,
  trim(p.first_name || ' ' || p.last_name) AS patient_name,
  u.full_name AS doctor_name
`;

async function getVisit(id) {
  const { rows } = await query(
    `SELECT ${VISIT_COLUMNS}
       FROM visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN users u ON u.id = v.doctor_id
      WHERE v.id = $1`,
    [id]
  );
  return rows[0] || null;
}

// A doctor may only touch their own records; admins touch anything.
async function canModify(user, visit) {
  if (user.role === 'admin') return true;
  return visit.doctor_id === user.id;
}

async function loadChildren(visitId) {
  const [rx, tests] = await Promise.all([
    query(
      `SELECT id, drug, dosage, frequency, duration, instructions, created_at
         FROM prescriptions WHERE visit_id = $1 ORDER BY id`,
      [visitId]
    ),
    query(
      `SELECT id, test_name, status, result_text, attachment_path,
              attachment_name, resulted_at, created_at
         FROM test_orders WHERE visit_id = $1 ORDER BY id`,
      [visitId]
    ),
  ]);
  return { prescriptions: rx.rows, test_orders: tests.rows };
}

/* ---------------- visits ---------------- */

// List visits — timeline source for a patient (FR-3.4)
router.get('/', async (req, res, next) => {
  try {
    const params = [];
    let where = 'TRUE';
    if (req.query.patient_id) {
      params.push(Number(req.query.patient_id));
      where = `v.patient_id = $${params.length}`;
    }
    if (req.user.role === 'doctor') {
      params.push(req.user.id);
      where += ` AND v.doctor_id = $${params.length}`;
    }
    params.push(50);
    const { rows } = await query(
      `SELECT ${VISIT_COLUMNS}
         FROM visits v
         JOIN patients p ON p.id = v.patient_id
         JOIN users u ON u.id = v.doctor_id
        WHERE ${where}
        ORDER BY v.visit_date DESC, v.id DESC
        LIMIT $${params.length}`,
      params
    );
    await audit({ userId: req.user.id, action: 'visits_viewed', entity: 'visit' });
    res.json({ visits: rows });
  } catch (err) {
    next(err);
  }
});

// Visit detail with prescriptions and test orders
router.get('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid visit id');
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');
    const children = await loadChildren(id);
    await audit({ userId: req.user.id, action: 'visit_viewed', entity: 'visit', entityId: id });
    res.json({ visit: { ...visit, ...children } });
  } catch (err) {
    next(err);
  }
});

// Create a visit, optionally with prescriptions and test orders (FR-3.1/3.2/3.3)
router.post('/', canWrite, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const patientId = Number(b.patient_id);
    if (!Number.isInteger(patientId)) throw badRequest('patient_id is required');

    const patientParams = [patientId];
    const scope = patientScope(req.user, 'p', patientParams);
    const { rows: patients } = await query(
      `SELECT p.id FROM patients p WHERE p.id = $1 AND NOT p.is_deleted AND ${scope}`,
      patientParams
    );
    if (patients.length === 0) throw notFound('Patient not found');

    const doctorId =
      b.doctor_id !== undefined && b.doctor_id !== null
        ? Number(b.doctor_id)
        : req.user.role === 'doctor'
          ? req.user.id
          : null;
    if (req.user.role === 'doctor' && doctorId !== req.user.id) {
      throw forbidden('Cannot create a visit for another doctor');
    }
    if (!Number.isInteger(doctorId)) {
      throw badRequest('doctor_id is required for admins');
    }
    const { rows: doctors } = await query(
      "SELECT id FROM users WHERE id = $1 AND role = 'doctor' AND is_active",
      [doctorId]
    );
    if (doctors.length === 0) throw badRequest('doctor_id must be an active doctor');
    if (b.appointment_id) {
      const linked = await query(
        'SELECT id FROM appointments WHERE id = $1 AND patient_id = $2 AND doctor_id = $3',
        [Number(b.appointment_id), patientId, doctorId]
      );
      if (!linked.rows.length) throw badRequest('Appointment does not match patient and doctor');
    }

    const visitDate = str(b.visit_date);
    if (!DATE_RE.test(visitDate)) throw badRequest('visit_date must be YYYY-MM-DD');
    const vitals = b.vitals ?? {};
    if (typeof vitals !== 'object' || Array.isArray(vitals)) {
      throw badRequest('vitals must be an object');
    }

    const client = await pool.connect();
    let visitId;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO visits
           (patient_id, doctor_id, appointment_id, visit_date, chief_complaint,
            symptoms, diagnosis, vitals, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          patientId,
          doctorId,
          Number.isInteger(Number(b.appointment_id)) && b.appointment_id
            ? Number(b.appointment_id)
            : null,
          visitDate,
          str(b.chief_complaint) || null,
          str(b.symptoms) || null,
          str(b.diagnosis) || null,
          JSON.stringify(vitals),
          str(b.notes) || null,
          req.user.id,
        ]
      );
      visitId = rows[0].id;

      for (const rx of Array.isArray(b.prescriptions) ? b.prescriptions : []) {
        if (!str(rx.drug)) throw badRequest('Each prescription needs a drug name');
        await client.query(
          `INSERT INTO prescriptions (visit_id, drug, dosage, frequency, duration, instructions)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            visitId,
            str(rx.drug),
            str(rx.dosage) || '—',
            str(rx.frequency) || '—',
            str(rx.duration) || '—',
            str(rx.instructions) || null,
          ]
        );
      }
      for (const t of Array.isArray(b.tests) ? b.tests : []) {
        if (!str(t.test_name)) throw badRequest('Each test order needs a test_name');
        await client.query(
          'INSERT INTO test_orders (visit_id, test_name) VALUES ($1, $2)',
          [visitId, str(t.test_name)]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await audit({
      userId: req.user.id,
      action: 'visit_created',
      entity: 'visit',
      entityId: visitId,
      details: { patient_id: patientId, date: visitDate },
    });

    const visit = await getVisit(visitId);
    const children = await loadChildren(visitId);
    res.status(201).json({ visit: { ...visit, ...children } });
  } catch (err) {
    next(err);
  }
});

// Edit clinical fields (optimistic concurrency via `version`)
router.patch('/:id', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid visit id');
    const b = req.body ?? {};
    if (!Number.isInteger(b.version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }

    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');

    const visitDate =
      b.visit_date !== undefined ? str(b.visit_date) : visit.visit_date;
    if (!DATE_RE.test(visitDate)) throw badRequest('visit_date must be YYYY-MM-DD');

    let vitals = visit.vitals;
    if (b.vitals !== undefined) {
      if (typeof b.vitals !== 'object' || Array.isArray(b.vitals)) {
        throw badRequest('vitals must be an object');
      }
      vitals = b.vitals;
    }

    const { rows } = await query(
      `UPDATE visits
          SET visit_date = $1, chief_complaint = $2, symptoms = $3,
              diagnosis = $4, vitals = $5, notes = $6,
              version = version + 1, updated_at = now()
        WHERE id = $7 AND version = $8
        RETURNING id`,
      [
        visitDate,
        b.chief_complaint !== undefined ? str(b.chief_complaint) || null : visit.chief_complaint,
        b.symptoms !== undefined ? str(b.symptoms) || null : visit.symptoms,
        b.diagnosis !== undefined ? str(b.diagnosis) || null : visit.diagnosis,
        JSON.stringify(vitals),
        b.notes !== undefined ? str(b.notes) || null : visit.notes,
        id,
        b.version,
      ]
    );
    if (rows.length === 0) {
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }

    await audit({
      userId: req.user.id,
      action: 'visit_updated',
      entity: 'visit',
      entityId: id,
      details: { fields: Object.keys(b).filter((k) => k !== 'version') },
    });

    const updated = await getVisit(id);
    const children = await loadChildren(id);
    res.json({ visit: { ...updated, ...children } });
  } catch (err) {
    next(err);
  }
});

/* ---------------- prescriptions (FR-3.2) ---------------- */

router.get('/:id/prescription-slip', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid visit id');
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');
    const [{ rows: prescriptions }, { rows: clinic }] = await Promise.all([
      query('SELECT drug, dosage, frequency, duration, instructions FROM prescriptions WHERE visit_id = $1 ORDER BY id', [id]),
      query('SELECT name FROM clinic_settings WHERE id = 1'),
    ]);
    if (!prescriptions.length) throw notFound('No prescriptions for this visit');
    await audit({ userId: req.user.id, action: 'prescription_printed', entity: 'visit', entityId: id });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="prescription-${id}.pdf"`);
    const doc = new PDFDocument({ margin: 55 });
    doc.pipe(res);
    doc.fontSize(18).text(clinic[0]?.name || 'Clinic');
    doc.moveDown().fontSize(14).text('Prescription');
    doc.moveDown(0.5).fontSize(11).text(`Patient: ${visit.patient_name}`);
    doc.text(`Doctor: ${visit.doctor_name}`).text(`Date: ${visit.visit_date}`);
    for (const rx of prescriptions) {
      doc.moveDown().font('Helvetica-Bold').text(rx.drug);
      doc.font('Helvetica').text(`Dosage: ${rx.dosage}`);
      doc.text(`Frequency: ${rx.frequency}`).text(`Duration: ${rx.duration}`);
      if (rx.instructions) doc.text(rx.instructions);
    }
    doc.end();
  } catch (err) { next(err); }
});

router.post('/:id/prescriptions', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');

    const b = req.body ?? {};
    const drug = str(b.drug);
    if (!drug) throw badRequest('drug is required');

    const { rows } = await query(
      `INSERT INTO prescriptions (visit_id, drug, dosage, frequency, duration, instructions)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, drug, dosage, frequency, duration, instructions, created_at`,
      [
        id,
        drug,
        str(b.dosage) || '—',
        str(b.frequency) || '—',
        str(b.duration) || '—',
        str(b.instructions) || null,
      ]
    );
    await audit({
      userId: req.user.id,
      action: 'prescription_added',
      entity: 'visit',
      entityId: id,
      details: { drug },
    });
    res.status(201).json({ prescription: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/prescriptions/:rxId', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const rxId = Number(req.params.rxId);
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');

    const { rows } = await query(
      'DELETE FROM prescriptions WHERE id = $1 AND visit_id = $2 RETURNING drug',
      [rxId, id]
    );
    if (rows.length === 0) throw notFound('Prescription not found');
    await audit({
      userId: req.user.id,
      action: 'prescription_removed',
      entity: 'visit',
      entityId: id,
      details: { drug: rows[0].drug },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- test orders (FR-3.3) ---------------- */

router.post('/:id/tests', canWrite, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');

    const testName = str(req.body?.test_name);
    if (!testName) throw badRequest('test_name is required');

    const { rows } = await query(
      'INSERT INTO test_orders (visit_id, test_name) VALUES ($1, $2) RETURNING *',
      [id, testName]
    );
    await audit({
      userId: req.user.id,
      action: 'test_ordered',
      entity: 'visit',
      entityId: id,
      details: { test_name: testName },
    });
    res.status(201).json({ test_order: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Record a result — multipart/form-data, optional attachment file
router.post(
  '/:id/tests/:testId/result',
  canWrite,
  authorizeResult,
  upload.single('attachment'),
  async (req, res, next) => {
    let savedPath;
    try {
      const id = Number(req.params.id);
      const testId = Number(req.params.testId);
      const visit = await getVisit(id);
      if (!visit) throw notFound('Visit not found');
      if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');

      const { rows: existing } = await query(
        'SELECT id FROM test_orders WHERE id = $1 AND visit_id = $2',
        [testId, id]
      );
      if (existing.length === 0) throw notFound('Test order not found');

      const resultText = str(req.body?.result_text);
      if (!resultText && !req.file) {
        throw badRequest('Provide result_text and/or an attachment');
      }
      if (req.file) {
        if (!validAttachment(req.file)) throw badRequest('Attachment content does not match its type');
        req.file.filename = randomUUID();
        const destination = path.join(UPLOAD_DIR, req.file.filename);
        await writeFile(destination, req.file.buffer, { flag: 'wx', mode: 0o600 });
        savedPath = destination;
      }

      const { rows } = await query(
        `UPDATE test_orders
            SET status = 'resulted', result_text = $1,
                attachment_path = COALESCE($2, attachment_path),
                attachment_name = COALESCE($3, attachment_name),
                resulted_at = now()
          WHERE id = $4
          RETURNING id, test_name, status, result_text, attachment_name, resulted_at`,
        [
          resultText || null,
          req.file ? req.file.filename : null,
          req.file ? req.file.originalname : null,
          testId,
        ]
      );
      savedPath = null;
      if (req.file && req.previousAttachment) {
        await unlink(path.join(UPLOAD_DIR, path.basename(req.previousAttachment))).catch(() => {});
      }
      await audit({
        userId: req.user.id,
        action: 'test_resulted',
        entity: 'visit',
        entityId: id,
        details: { test_id: testId, attachment: Boolean(req.file) },
      });
      res.json({ test_order: rows[0] });
    } catch (err) {
      if (savedPath) await unlink(savedPath).catch(() => {});
      next(err);
    }
  }
);

// Download a result attachment
router.get('/:id/tests/:testId/attachment', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const testId = Number(req.params.testId);
    const visit = await getVisit(id);
    if (!visit) throw notFound('Visit not found');
    if (!(await canModify(req.user, visit))) throw forbidden('Not your visit record');
    const { rows } = await query(
      'SELECT attachment_path, attachment_name FROM test_orders WHERE id = $1 AND visit_id = $2',
      [testId, id]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      throw notFound('No attachment for this test');
    }
    const filePath = path.join(UPLOAD_DIR, path.basename(rows[0].attachment_path));
    if (!existsSync(filePath)) throw notFound('Attachment file missing');
    await audit({ userId: req.user.id, action: 'attachment_downloaded', entity: 'visit', entityId: id });
    res.download(filePath, rows[0].attachment_name || 'attachment');
  } catch (err) {
    next(err);
  }
});

export default router;
