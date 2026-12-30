import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { badRequest } from '../middleware/errors.js';

const router = Router();

// Reports are an administrator feature (role table)
const canReport = requireRole('admin');

router.use(requireAuth);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v) => (v == null ? '' : String(v).trim());
const money = (n) => Number(n || 0).toFixed(2);

const STATUS_LABEL = {
  scheduled: 'Scheduled',
  checked_in: 'Checked in',
  in_consultation: 'In consultation',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

function parseRange(req) {
  const from = str(req.query.from);
  const to = str(req.query.to) || from;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    throw badRequest('from and to must be YYYY-MM-DD');
  }
  if (from > to) throw badRequest('from must be on or before to');
  return { from, to };
}

// Clinic wall-clock "today" — matches how appointment/visit dates are stored
// (plain DATEs entered by staff), not the server's UTC day.
const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

/* ---------------- dashboard (FR-5.1) ---------------- */

router.get('/dashboard', async (req, res, next) => {
  try {
    const today = todayISO();
    const doctor = req.user.role === 'doctor' ? req.user.id : null;

    const [appts, payments, followups, visits] = await Promise.all([
      query(
        `SELECT status, count(*)::int AS count
           FROM appointments
          WHERE appointment_date = $1::date AND ($2::int IS NULL OR doctor_id = $2)
          GROUP BY status`,
        [today, doctor]
      ),
      query(
        `SELECT COALESCE(sum(p.amount), 0) AS revenue
           FROM payments p
           JOIN invoices i ON i.id = p.invoice_id
          WHERE p.paid_at = $1::date AND i.status <> 'void' AND $2::int IS NULL`,
        [today, doctor]
      ),
      query(
        `SELECT count(*)::int AS count
           FROM appointments
          WHERE status = 'scheduled' AND appointment_date >= $1::date
            AND ($2::int IS NULL OR doctor_id = $2)`,
        [today, doctor]
      ),
      query(
        `SELECT count(*)::int AS count FROM visits WHERE visit_date = $1::date
          AND ($2::int IS NULL OR doctor_id = $2)`,
        [today, doctor]
      ),
    ]);

    const byStatus = {};
    for (const row of appts.rows) byStatus[row.status] = row.count;
    const appointmentsToday = appts.rows.reduce((s, r) => s + r.count, 0);
    const inClinic = (byStatus.checked_in || 0) + (byStatus.in_consultation || 0);

    const upcoming = await query(
      `SELECT a.id, a.patient_id,
              to_char(a.start_time, 'HH24:MI') AS start_time,
              a.status, a.reason, a.is_walk_in,
              trim(p.first_name || ' ' || p.last_name) AS patient_name,
              u.full_name AS doctor_name
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN users u ON u.id = a.doctor_id
        WHERE a.appointment_date = $1::date
          AND ($2::int IS NULL OR a.doctor_id = $2)
          AND a.status NOT IN ('cancelled', 'no_show')
        ORDER BY a.start_time`,
      [today, doctor]
    );

    res.json({
      today,
      appointments_today: appointmentsToday,
      appointments_by_status: byStatus,
      in_clinic: inClinic,
      revenue_today: money(payments.rows[0].revenue),
      pending_followups: followups.rows[0].count,
      visits_today: visits.rows[0].count,
      todays_appointments: upcoming.rows,
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- report data (FR-5.2) ---------------- */

// Shared row builders so the JSON endpoint and the exports agree.
async function buildReport(type, from, to) {
  switch (type) {
    case 'appointments_by_status': {
      const { rows } = await query(
        `SELECT status, count(*)::int AS count
           FROM appointments
          WHERE appointment_date BETWEEN $1::date AND $2::date
          GROUP BY status
          ORDER BY count DESC`,
        [from, to]
      );
      const total = rows.reduce((s, r) => s + r.count, 0);
      return {
        title: 'Appointments by status',
        columns: [
          { key: 'status', label: 'Status' },
          { key: 'count', label: 'Appointments' },
          { key: 'share', label: 'Share' },
        ],
        rows: rows.map((r) => ({
          status: STATUS_LABEL[r.status] ?? r.status,
          count: r.count,
          share: total ? `${((r.count / total) * 100).toFixed(1)}%` : '0%',
        })),
        total_row: { status: 'Total', count: total, share: '100%' },
      };
    }

    case 'revenue': {
      const [totals, byMethod, byDay] = await Promise.all([
        query(
          `SELECT COALESCE(sum(p.amount), 0) AS total, count(*)::int AS payments
             FROM payments p
             JOIN invoices i ON i.id = p.invoice_id
            WHERE p.paid_at BETWEEN $1::date AND $2::date AND i.status <> 'void'`,
          [from, to]
        ),
        query(
          `SELECT p.method, sum(p.amount) AS total, count(*)::int AS payments
             FROM payments p
             JOIN invoices i ON i.id = p.invoice_id
            WHERE p.paid_at BETWEEN $1::date AND $2::date AND i.status <> 'void'
            GROUP BY p.method
            ORDER BY total DESC`,
          [from, to]
        ),
        query(
          `SELECT to_char(p.paid_at, 'YYYY-MM-DD') AS day, sum(p.amount) AS total
             FROM payments p
             JOIN invoices i ON i.id = p.invoice_id
            WHERE p.paid_at BETWEEN $1::date AND $2::date AND i.status <> 'void'
            GROUP BY p.paid_at
            ORDER BY p.paid_at`,
          [from, to]
        ),
      ]);
      const byMethodRows = byMethod.rows.map((r) => ({
        method: r.method,
        payments: r.payments,
        total: money(r.total),
      }));
      const byDayRows = byDay.rows.map((r) => ({ day: r.day, total: money(r.total) }));
      const total = money(totals.rows[0].total);

      // primary table = revenue by method; daily series kept separately
      return {
        title: 'Revenue',
        columns: [
          { key: 'method', label: 'Method' },
          { key: 'payments', label: 'Payments' },
          { key: 'total', label: 'Total' },
        ],
        rows: byMethodRows,
        total_row: {
          method: 'Total',
          payments: totals.rows[0].payments,
          total,
        },
        extra: { total, by_day: byDayRows, payments_count: totals.rows[0].payments },
      };
    }

    case 'patient_visits': {
      const [total, byDay] = await Promise.all([
        query(
          `SELECT count(*)::int AS count FROM visits
            WHERE visit_date BETWEEN $1::date AND $2::date`,
          [from, to]
        ),
        query(
          `SELECT to_char(visit_date, 'YYYY-MM-DD') AS day, count(*)::int AS count
             FROM visits
            WHERE visit_date BETWEEN $1::date AND $2::date
            GROUP BY visit_date
            ORDER BY visit_date`,
          [from, to]
        ),
      ]);
      return {
        title: 'Patient visits',
        columns: [
          { key: 'day', label: 'Date' },
          { key: 'count', label: 'Visits' },
        ],
        rows: byDay.rows.map((r) => ({ day: r.day, count: r.count })),
        total_row: { day: 'Total', count: total.rows[0].count },
        extra: { total: total.rows[0].count },
      };
    }

    case 'doctor_workload': {
      const { rows } = await query(
        `SELECT u.id, u.full_name,
                count(DISTINCT a.id)::int AS appointments,
                CAST(count(DISTINCT a.id) FILTER (WHERE a.status = 'completed') AS int) AS completed,
                count(DISTINCT v.id)::int AS visits
           FROM users u
           LEFT JOIN appointments a
             ON a.doctor_id = u.id
            AND a.appointment_date BETWEEN $1::date AND $2::date
           LEFT JOIN visits v
             ON v.doctor_id = u.id
            AND v.visit_date BETWEEN $1::date AND $2::date
          WHERE u.role = 'doctor'
          GROUP BY u.id, u.full_name
          ORDER BY appointments DESC, visits DESC`,
        [from, to]
      );
      return {
        title: 'Doctor workload',
        columns: [
          { key: 'doctor', label: 'Doctor' },
          { key: 'appointments', label: 'Appointments' },
          { key: 'completed', label: 'Completed' },
          { key: 'visits', label: 'Visits' },
        ],
        rows: rows.map((r) => ({
          doctor: r.full_name,
          appointments: r.appointments,
          completed: r.completed,
          visits: r.visits,
        })),
      };
    }

    default:
      throw badRequest(
        `Unknown report type: ${type} (use appointments_by_status, revenue, patient_visits or doctor_workload)`
      );
  }
}

const REPORT_TYPES = [
  'appointments_by_status',
  'revenue',
  'patient_visits',
  'doctor_workload',
];

// All four reports for the selected period in one call
router.get('/summary', canReport, async (req, res, next) => {
  try {
    const { from, to } = parseRange(req);
    const reports = {};
    for (const type of REPORT_TYPES) {
      reports[type] = await buildReport(type, from, to);
    }
    res.json({ from, to, reports });
  } catch (err) {
    next(err);
  }
});

/* ---------------- export: CSV & PDF (FR-5.3) ---------------- */

function toCsv(report) {
  const esc = (v) => {
    let s = String(v ?? '');
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [report.columns.map((c) => esc(c.label)).join(',')];
  for (const row of report.rows) {
    lines.push(report.columns.map((c) => esc(row[c.key])).join(','));
  }
  if (report.total_row) {
    lines.push(report.columns.map((c) => esc(report.total_row[c.key])).join(','));
  }
  return lines.join('\r\n');
}

function toPdf(res, report, meta) {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${report.title.replace(/\s+/g, '-').toLowerCase()}-${meta.from}-${meta.to}.pdf"`
  );
  doc.pipe(res);

  doc.fontSize(16).font('Helvetica-Bold').text('CLINIC — Report');
  doc.moveDown(0.3);
  doc.fontSize(13).text(report.title);
  doc.fontSize(9).font('Helvetica').fillColor('#555555')
    .text(`Period: ${meta.from} to ${meta.to}`);
  doc.fillColor('#000000').moveDown(1.2);

  // column layout: spread evenly across the page width
  const pageWidth = 495;
  const colWidth = pageWidth / report.columns.length;
  let y = doc.y;

  const drawRow = (row, bold = false) => {
    if (y > 760) {
      doc.addPage();
      y = 60;
    }
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    report.columns.forEach((c, i) => {
      doc.text(String(row[c.key] ?? ''), 50 + i * colWidth, y, {
        width: colWidth - 8,
      });
    });
    y += 16;
  };

  doc.font('Helvetica-Bold');
  drawRow(Object.fromEntries(report.columns.map((c) => [c.key, c.label])), true);
  doc.moveTo(50, y - 3).lineTo(545, y - 3).strokeColor('#cccccc').stroke();
  y += 3;

  doc.font('Helvetica');
  for (const row of report.rows) drawRow(row);
  if (report.total_row) {
    doc.moveTo(50, y - 3).lineTo(545, y - 3).strokeColor('#cccccc').stroke();
    y += 3;
    drawRow(report.total_row, true);
  }

  // daily series note for revenue
  if (report.extra?.by_day?.length) {
    y += 10;
    doc.font('Helvetica-Bold').fontSize(10).text('Daily revenue', 50, y);
    y += 16;
    doc.font('Helvetica').fontSize(9);
    for (const d of report.extra.by_day) {
      if (y > 780) {
        doc.addPage();
        y = 60;
      }
      doc.text(`${d.day}    ${d.total}`, 50, y);
      y += 14;
    }
  }

  doc.fontSize(8).font('Helvetica').fillColor('#999999')
    .text(
      `Generated ${new Date().toISOString().slice(0, 19).replace('T', ' ')} — Clinic Management System`,
      50,
      790,
      { width: 495, align: 'center' }
    );
  doc.end();
}

router.get('/export', canReport, async (req, res, next) => {
  try {
    const { from, to } = parseRange(req);
    const type = str(req.query.type);
    const format = str(req.query.format) || 'csv';
    const report = await buildReport(type, from, to);

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${report.title.replace(/\s+/g, '-').toLowerCase()}-${from}-${to}.csv"`
      );
      // BOM so Excel opens UTF-8 correctly
      return res.send(`\uFEFF${toCsv(report)}`);
    }
    if (format === 'pdf') {
      return toPdf(res, report, { from, to });
    }
    throw badRequest('format must be csv or pdf');
  } catch (err) {
    next(err);
  }
});

export default router;
