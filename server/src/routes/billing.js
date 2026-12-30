import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { query, pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest, forbidden, notFound } from '../middleware/errors.js';
import { audit } from '../util/audit.js';

const router = Router();

// Receptionists and admins enter billing (role table); admins configure the
// price list and void invoices. Everyone authenticated may read.
const canBill = requireRole('admin', 'receptionist');
const canAdmin = requireRole('admin');

router.use(requireAuth, requireRole('admin', 'receptionist'));

const CATEGORIES = ['consultation', 'procedure', 'test', 'medicine', 'other'];
const METHODS = ['cash', 'card', 'insurance'];
const str = (v) => (v == null ? '' : String(v).trim());
const money = (n) => Number(n).toFixed(2);
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

/* ---------------- price list (FR-4.2) ---------------- */

const PRICE_COLUMNS = 'id, name, category, unit_price, is_active, version, created_at, updated_at';

router.get('/price-list', async (req, res, next) => {
  try {
    const onlyActive = req.query.active !== 'false';
    const { rows } = await query(
      `SELECT ${PRICE_COLUMNS} FROM price_items
        WHERE (${onlyActive ? 'is_active' : 'TRUE'})
        ORDER BY category, name`,
      []
    );
    res.json({ price_items: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/price-list', canAdmin, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const name = str(b.name);
    const category = str(b.category) || 'other';
    const price = Number(b.unit_price);
    if (!name) throw badRequest('name is required');
    if (!CATEGORIES.includes(category)) throw badRequest(`category must be one of: ${CATEGORIES.join(', ')}`);
    if (!Number.isFinite(price) || price < 0) throw badRequest('unit_price must be a positive number');

    const { rows } = await query(
      `INSERT INTO price_items (name, category, unit_price)
       VALUES ($1, $2, $3) RETURNING ${PRICE_COLUMNS}`,
      [name, category, price]
    );
    await audit({
      userId: req.user.id,
      action: 'price_item_created',
      entity: 'price_item',
      entityId: rows[0].id,
      details: { name, category, unit_price: price },
    });
    res.status(201).json({ price_item: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.patch('/price-list/:id', canAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    if (!Number.isInteger(b.version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }
    const { rows: existing } = await query('SELECT * FROM price_items WHERE id = $1', [id]);
    if (existing.length === 0) throw notFound('Price item not found');
    const cur = existing[0];

    const name = b.name !== undefined ? str(b.name) : cur.name;
    const category = b.category !== undefined ? str(b.category) : cur.category;
    const price = b.unit_price !== undefined ? Number(b.unit_price) : Number(cur.unit_price);
    const active = b.is_active !== undefined ? Boolean(b.is_active) : cur.is_active;
    if (!name) throw badRequest('name is required');
    if (!CATEGORIES.includes(category)) throw badRequest(`category must be one of: ${CATEGORIES.join(', ')}`);
    if (!Number.isFinite(price) || price < 0) throw badRequest('unit_price must be a positive number');

    const { rows } = await query(
      `UPDATE price_items
          SET name = $1, category = $2, unit_price = $3, is_active = $4,
              version = version + 1, updated_at = now()
        WHERE id = $5 AND version = $6
        RETURNING ${PRICE_COLUMNS}`,
      [name, category, price, active, id, b.version]
    );
    if (rows.length === 0) {
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }
    await audit({
      userId: req.user.id,
      action: 'price_item_updated',
      entity: 'price_item',
      entityId: id,
      details: { name, unit_price: price, is_active: active },
    });
    res.json({ price_item: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Deactivate rather than delete so historical invoices keep their context
router.delete('/price-list/:id', canAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await query(
      `UPDATE price_items SET is_active = FALSE, version = version + 1, updated_at = now()
        WHERE id = $1 RETURNING name`,
      [id]
    );
    if (rows.length === 0) throw notFound('Price item not found');
    await audit({
      userId: req.user.id,
      action: 'price_item_deactivated',
      entity: 'price_item',
      entityId: id,
      details: { name: rows[0].name },
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- suggested items from a visit (FR-4.1) ---------------- */

router.get('/suggest', async (req, res, next) => {
  try {
    const visitId = Number(req.query.visit_id);
    if (!Number.isInteger(visitId)) throw badRequest('visit_id is required');
    const { rows: visits } = await query(
      'SELECT id, patient_id, visit_date FROM visits WHERE id = $1',
      [visitId]
    );
    if (visits.length === 0) throw notFound('Visit not found');

    const { rows: prices } = await query(
      'SELECT name, category, unit_price FROM price_items WHERE is_active',
      []
    );
    const findPrice = (name, category) =>
      prices.find(
        (p) => p.name.toLowerCase() === String(name).toLowerCase() && p.category === category
      ) ||
      prices.find((p) => p.name.toLowerCase() === String(name).toLowerCase()) ||
      null;

    const items = [];

    // consultation fee — first active consultation entry on the price list
    const consult = prices.find((p) => p.category === 'consultation');
    items.push({
      description: consult ? consult.name : 'Consultation',
      category: 'consultation',
      quantity: 1,
      unit_price: consult ? Number(consult.unit_price) : 0,
    });

    const { rows: tests } = await query(
      'SELECT test_name FROM test_orders WHERE visit_id = $1 ORDER BY id',
      [visitId]
    );
    for (const t of tests) {
      const match = findPrice(t.test_name, 'test');
      items.push({
        description: t.test_name,
        category: 'test',
        quantity: 1,
        unit_price: match ? Number(match.unit_price) : 0,
      });
    }

    const { rows: meds } = await query(
      'SELECT drug, dosage FROM prescriptions WHERE visit_id = $1 ORDER BY id',
      [visitId]
    );
    for (const m of meds) {
      const match = findPrice(m.drug, 'medicine');
      items.push({
        description: match ? `${m.drug} ${m.dosage}`.trim() : `${m.drug} ${m.dosage}`.trim(),
        category: 'medicine',
        quantity: 1,
        unit_price: match ? Number(match.unit_price) : 0,
      });
    }

    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/* ---------------- invoices ---------------- */

const INVOICE_COLUMNS = `
  i.id, i.invoice_number, i.patient_id, i.visit_id, i.status,
  i.subtotal, i.total, i.paid_amount, i.insurance_claim_ref, i.notes,
  i.version, i.created_at, i.updated_at,
  trim(p.first_name || ' ' || p.last_name) AS patient_name,
  to_char(v.visit_date, 'YYYY-MM-DD') AS visit_date
`;

function validateItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw badRequest('items must be a non-empty array');
  }
  if (raw.length > 200) throw badRequest('Too many items (max 200)');
  return raw.map((it) => {
    const description = str(it?.description);
    const category = str(it?.category) || 'other';
    const quantity = Number(it?.quantity ?? 1);
    const unitPrice = Number(it?.unit_price);
    if (!description) throw badRequest('Each item needs a description');
    if (!CATEGORIES.includes(category)) {
      throw badRequest(`Item category must be one of: ${CATEGORIES.join(', ')}`);
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      throw badRequest('Item quantity must be between 1 and 10000');
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10000000) {
      throw badRequest('Item unit_price must be a positive number');
    }
    return {
      description,
      category,
      quantity,
      unit_price: Math.round(unitPrice * 100) / 100,
      amount: Math.round(unitPrice * 100) / 100 * quantity,
    };
  });
}

async function getInvoice(id) {
  const { rows } = await query(
    `SELECT ${INVOICE_COLUMNS}
       FROM invoices i
       JOIN patients p ON p.id = i.patient_id
       LEFT JOIN visits v ON v.id = i.visit_id
      WHERE i.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function loadChildren(invoiceId) {
  const [items, payments] = await Promise.all([
    query(
      `SELECT id, description, category, quantity, unit_price, amount
         FROM invoice_items WHERE invoice_id = $1 ORDER BY id`,
      [invoiceId]
    ),
    query(
      `SELECT id, amount, method, reference,
              to_char(paid_at, 'YYYY-MM-DD') AS paid_at, created_at
         FROM payments WHERE invoice_id = $1 ORDER BY paid_at DESC, id DESC`,
      [invoiceId]
    ),
  ]);
  return { items: items.rows, payments: payments.rows };
}

// Create an invoice from itemized charges (FR-4.1/4.2/4.5)
router.post('/invoices', canBill, async (req, res, next) => {
  try {
    const b = req.body ?? {};
    const patientId = Number(b.patient_id);
    if (!Number.isInteger(patientId)) throw badRequest('patient_id is required');
    const { rows: patients } = await query(
      'SELECT id FROM patients WHERE id = $1 AND is_deleted = FALSE',
      [patientId]
    );
    if (patients.length === 0) throw notFound('Patient not found');

    const visitId = Number.isInteger(Number(b.visit_id)) && b.visit_id ? Number(b.visit_id) : null;
    if (visitId) {
      const { rows: visits } = await query(
        'SELECT id, patient_id FROM visits WHERE id = $1',
        [visitId]
      );
      if (visits.length === 0) throw notFound('Visit not found');
      if (visits[0].patient_id !== patientId) {
        throw badRequest('visit_id does not belong to this patient');
      }
    }

    const items = validateItems(b.items);
    const subtotal = Math.round(items.reduce((s, it) => s + it.amount, 0) * 100) / 100;

    const client = await pool.connect();
    let invoiceId;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO invoices
           (patient_id, visit_id, subtotal, total, insurance_claim_ref, notes, created_by)
         VALUES ($1, $2, $3, $3, $4, $5, $6)
         RETURNING id`,
        [
          patientId,
          visitId,
          subtotal,
          str(b.insurance_claim_ref) || null,
          str(b.notes) || null,
          req.user.id,
        ]
      );
      invoiceId = rows[0].id;
      const number = `INV-${new Date().getFullYear()}-${String(invoiceId).padStart(5, '0')}`;
      await client.query('UPDATE invoices SET invoice_number = $1 WHERE id = $2', [
        number,
        invoiceId,
      ]);
      for (const it of items) {
        await client.query(
          `INSERT INTO invoice_items (invoice_id, description, category, quantity, unit_price, amount)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [invoiceId, it.description, it.category, it.quantity, it.unit_price, it.amount]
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
      action: 'invoice_created',
      entity: 'invoice',
      entityId: invoiceId,
      details: { patient_id: patientId, total: subtotal, items: items.length },
    });

    const invoice = await getInvoice(invoiceId);
    const children = await loadChildren(invoiceId);
    res.status(201).json({ invoice: { ...invoice, ...children } });
  } catch (err) {
    next(err);
  }
});

// List invoices (balance overview)
router.get('/invoices', async (req, res, next) => {
  try {
    const params = [];
    const where = [];
    if (req.query.patient_id) {
      params.push(Number(req.query.patient_id));
      where.push(`i.patient_id = $${params.length}`);
    }
    if (req.query.status) {
      params.push(str(req.query.status));
      where.push(`i.status = $${params.length}`);
    }
    const { rows } = await query(
      `SELECT ${INVOICE_COLUMNS},
              (i.total - i.paid_amount) AS balance
         FROM invoices i
         JOIN patients p ON p.id = i.patient_id
         LEFT JOIN visits v ON v.id = i.visit_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT 500`,
      params
    );
    res.json({ invoices: rows });
  } catch (err) {
    next(err);
  }
});

router.get('/invoices/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw badRequest('Invalid invoice id');
    const invoice = await getInvoice(id);
    if (!invoice) throw notFound('Invoice not found');
    const children = await loadChildren(id);
    res.json({
      invoice: {
        ...invoice,
        ...children,
        balance: Math.round((invoice.total - invoice.paid_amount) * 100) / 100,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Edit insurance claim reference / notes (FR-4.5)
router.patch('/invoices/:id', canBill, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    if (!Number.isInteger(b.version)) {
      throw badRequest('version is required for updates (optimistic concurrency)');
    }
    const invoice = await getInvoice(id);
    if (!invoice) throw notFound('Invoice not found');
    if (invoice.status === 'void') throw badRequest('Cannot edit a void invoice');

    const { rows } = await query(
      `UPDATE invoices
          SET insurance_claim_ref = $1, notes = $2,
              version = version + 1, updated_at = now()
        WHERE id = $3 AND version = $4
        RETURNING id`,
      [
        b.insurance_claim_ref !== undefined
          ? str(b.insurance_claim_ref) || null
          : invoice.insurance_claim_ref,
        b.notes !== undefined ? str(b.notes) || null : invoice.notes,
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
      action: 'invoice_updated',
      entity: 'invoice',
      entityId: id,
      details: { fields: Object.keys(b).filter((k) => k !== 'version') },
    });
    const updated = await getInvoice(id);
    const children = await loadChildren(id);
    res.json({ invoice: { ...updated, ...children } });
  } catch (err) {
    next(err);
  }
});

// Record a payment — partial payments supported (FR-4.3)
router.post('/invoices/:id/payments', canBill, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    const amount = Math.round(Number(b.amount) * 100) / 100;
    const method = str(b.method);
    if (!Number.isFinite(amount) || amount <= 0) throw badRequest('amount must be greater than 0');
    if (!METHODS.includes(method)) throw badRequest(`method must be one of: ${METHODS.join(', ')}`);
    if (b.paid_at !== undefined && b.paid_at !== null && b.paid_at !== '') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str(b.paid_at))) {
        throw badRequest('paid_at must be YYYY-MM-DD');
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: locked } = await client.query(
        'SELECT total, paid_amount, status FROM invoices WHERE id = $1 FOR UPDATE', [id]
      );
      const invoice = locked[0];
      if (!invoice) throw notFound('Invoice not found');
      if (invoice.status === 'void') throw badRequest('Cannot pay a void invoice');
      const outstanding = Math.round((invoice.total - invoice.paid_amount) * 100) / 100;
      if (amount > outstanding) {
        throw badRequest(`Payment exceeds outstanding balance (${money(outstanding)} remaining)`);
      }
      await client.query(
        `INSERT INTO payments (invoice_id, amount, method, reference, paid_at, created_by)
         VALUES ($1, $2, $3, $4, $5::date, $6)`,
        [
          id,
          amount,
          method,
          str(b.reference) || null,
          // clinic wall-clock date (DB's CURRENT_DATE is UTC and can drift
          // a day behind the clinic's local date)
          str(b.paid_at) || localToday(),
          req.user.id,
        ]
      );
      const newPaid = Math.round((Number(invoice.paid_amount) + amount) * 100) / 100;
      const newStatus = newPaid >= invoice.total ? 'paid' : 'partial';
      const { rows } = await client.query(
        `UPDATE invoices
            SET paid_amount = $1, status = $2,
                version = version + 1, updated_at = now()
          WHERE id = $3
          RETURNING id`,
        [newPaid, newStatus, id]
      );
      if (rows.length === 0) throw badRequest('Invoice changed concurrently, retry');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await audit({
      userId: req.user.id,
      action: 'payment_recorded',
      entity: 'invoice',
      entityId: id,
      details: { amount, method, reference: str(b.reference) || null },
    });

    const updated = await getInvoice(id);
    const children = await loadChildren(id);
    res.status(201).json({
      invoice: { ...updated, ...children, balance: Math.round((updated.total - updated.paid_amount) * 100) / 100 },
    });
  } catch (err) {
    next(err);
  }
});

// Void an invoice — admin only, only while nothing has been paid
router.post('/invoices/:id/void', canAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const invoice = await getInvoice(id);
    if (!invoice) throw notFound('Invoice not found');
    if (invoice.status === 'void') throw badRequest('Invoice is already void');
    if (invoice.paid_amount > 0) {
      throw badRequest('Cannot void an invoice with payments — refund first');
    }
    const { rows } = await query(
      `UPDATE invoices SET status = 'void', version = version + 1, updated_at = now()
        WHERE id = $1 AND version = $2 RETURNING id`,
      [id, invoice.version]
    );
    if (rows.length === 0) {
      return res.status(409).json({
        error: 'This record was changed by someone else. Refresh and try again.',
      });
    }
    await audit({
      userId: req.user.id,
      action: 'invoice_voided',
      entity: 'invoice',
      entityId: id,
      details: { invoice_number: invoice.invoice_number, total: invoice.total },
    });
    const updated = await getInvoice(id);
    const children = await loadChildren(id);
    res.json({ invoice: { ...updated, ...children } });
  } catch (err) {
    next(err);
  }
});

/* ---------------- PDF output (FR-4.4) ---------------- */

router.get('/invoices/:id/pdf', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const invoice = await getInvoice(id);
    if (!invoice) throw notFound('Invoice not found');
    const { items, payments } = await loadChildren(id);

    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${invoice.invoice_number || `invoice-${id}`}.pdf"`
    );
    doc.pipe(res);

    const fmt = (n) => money(n);
    const balance = Math.round((Number(invoice.total) - Number(invoice.paid_amount)) * 100) / 100;
    const issued = new Date(invoice.created_at).toISOString().slice(0, 10);

    // header
    doc.fontSize(20).font('Helvetica-Bold').text('CLINIC', { continued: true });
    doc.fontSize(12).font('Helvetica').text('  —  Invoice', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(14).font('Helvetica-Bold').text(invoice.invoice_number || `INV-${id}`);
    doc.fontSize(10).font('Helvetica').fillColor('#555555')
      .text(`Issued: ${issued}`);
    doc.fillColor('#000000').moveDown(1);

    // parties
    doc.fontSize(10).font('Helvetica-Bold').text('BILL TO');
    doc.font('Helvetica').text(invoice.patient_name);
    if (invoice.visit_date) {
      doc.fillColor('#555555').text(`Related visit: ${invoice.visit_date}`);
      doc.fillColor('#000000');
    }
    if (invoice.insurance_claim_ref) {
      doc.font('Helvetica').text(`Insurance claim: ${invoice.insurance_claim_ref}`);
    }
    doc.moveDown(1.5);

    // items table
    const tableTop = doc.y;
    const cols = { desc: 50, cat: 270, qty: 340, unit: 390, amount: 470 };
    doc.font('Helvetica-Bold').fontSize(9);
    doc.text('Description', cols.desc, tableTop);
    doc.text('Category', cols.cat, tableTop);
    doc.text('Qty', cols.qty, tableTop, { width: 40, align: 'right' });
    doc.text('Unit price', cols.unit, tableTop, { width: 70, align: 'right' });
    doc.text('Amount', cols.amount, tableTop, { width: 75, align: 'right' });
    doc.moveTo(50, tableTop + 14).lineTo(545, tableTop + 14).strokeColor('#cccccc').stroke();

    let y = tableTop + 22;
    doc.font('Helvetica').fontSize(9);
    for (const it of items) {
      if (y > 750) {
        doc.addPage();
        y = 60;
      }
      doc.text(it.description, cols.desc, y, { width: 210 });
      doc.text(it.category, cols.cat, y, { width: 65 });
      doc.text(String(it.quantity), cols.qty, y, { width: 40, align: 'right' });
      doc.text(fmt(it.unit_price), cols.unit, y, { width: 70, align: 'right' });
      doc.text(fmt(it.amount), cols.amount, y, { width: 75, align: 'right' });
      y += 18;
    }
    doc.moveTo(50, y).lineTo(545, y).strokeColor('#cccccc').stroke();

    // totals
    y += 12;
    const totalLine = (label, value, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      doc.text(label, 330, y, { width: 100, align: 'right' });
      doc.text(fmt(value), 440, y, { width: 105, align: 'right' });
      y += 16;
    };
    totalLine('Subtotal', invoice.subtotal);
    totalLine('Total', invoice.total, true);
    totalLine('Paid', invoice.paid_amount);
    totalLine('Balance due', balance, true);

    // payments
    if (payments.length > 0) {
      y += 10;
      doc.font('Helvetica-Bold').fontSize(10).text('Payments', 50, y);
      y += 16;
      doc.font('Helvetica').fontSize(9);
      for (const p of payments) {
        doc.text(
          `${p.paid_at}  ${p.method}  ${fmt(p.amount)}${p.reference ? `  (${p.reference})` : ''}`,
          50,
          y
        );
        y += 14;
      }
    }

    if (invoice.notes) {
      y += 10;
      doc.font('Helvetica-Bold').fontSize(10).text('Notes', 50, y);
      y += 15;
      doc.font('Helvetica').fontSize(9).text(invoice.notes, 50, y, { width: 495 });
    }

    if (invoice.status === 'void') {
      doc.fontSize(26).font('Helvetica-Bold').fillColor('#cccccc')
        .text('VOID', 50, 400, { width: 495, align: 'center', rotate: -20 });
      doc.fillColor('#000000');
    }

    doc.fontSize(8).font('Helvetica').fillColor('#999999')
      .text(
        `Generated ${new Date().toISOString().slice(0, 19).replace('T', ' ')} — Clinic Management System`,
        50,
        790,
        { width: 495, align: 'center' }
      );

    doc.end();
  } catch (err) {
    next(err);
  }
});

export default router;
