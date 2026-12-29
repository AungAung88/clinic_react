import bcrypt from 'bcryptjs';
import { query, pool } from './pool.js';

const email = (process.env.ADMIN_EMAIL || 'admin@clinic.local').toLowerCase();
const password = process.env.ADMIN_PASSWORD || 'Admin123!';
const fullName = process.env.ADMIN_NAME || 'Clinic Administrator';

async function ensureAdmin() {
  const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    console.log(`admin already exists: ${email}`);
    return;
  }
  const passwordHash = await bcrypt.hash(password, 10);
  await query(
    `INSERT INTO users (email, password_hash, full_name, role)
     VALUES ($1, $2, $3, 'admin')`,
    [email, passwordHash, fullName]
  );
  console.log(`created admin user: ${email} (password: ${password})`);
}

// Mon-Fri 09:00-17:00, 20-minute slots for every doctor who has none (FR-2.3)
async function ensureDoctorSchedules() {
  const { rows: doctors } = await query(
    "SELECT id, full_name FROM users WHERE role = 'doctor'"
  );
  for (const doctor of doctors) {
    let created = 0;
    for (let weekday = 1; weekday <= 5; weekday++) {
      const res = await query(
        `INSERT INTO doctor_schedules (user_id, weekday, start_time, end_time, slot_minutes)
         SELECT $1, $2, '09:00', '17:00', 20
          WHERE NOT EXISTS (
            SELECT 1 FROM doctor_schedules WHERE user_id = $1 AND weekday = $2
          )`,
        [doctor.id, weekday]
      );
      created += res.rowCount;
    }
    if (created > 0) {
      console.log(`schedules: ${created} weekday(s) added for ${doctor.full_name}`);
    }
  }
}

// A few demo appointments so the calendar is not empty (only if none exist)
async function ensureDemoAppointments() {
  const { rows: countRows } = await query('SELECT count(*)::int AS n FROM appointments');
  if (countRows[0].n > 0) return;

  const { rows: patients } = await query(
    'SELECT id FROM patients WHERE is_deleted = FALSE ORDER BY id LIMIT 3'
  );
  const { rows: doctors } = await query(
    "SELECT id FROM users WHERE role = 'doctor' AND is_active ORDER BY id"
  );
  if (patients.length === 0 || doctors.length === 0) return;

  // Next weekday (Mon-Fri) from today
  const d = new Date();
  do {
    d.setDate(d.getDate() + 1);
  } while (d.getDay() === 0 || d.getDay() === 6);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const slots = ['09:00', '09:20', '10:40'];
  for (let i = 0; i < Math.min(patients.length, slots.length); i++) {
    const [h, m] = slots[i].split(':').map(Number);
    const endMin = h * 60 + m + 20;
    const end = `${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(
      endMin % 60
    ).padStart(2, '0')}`;
    await query(
      `INSERT INTO appointments
         (patient_id, doctor_id, appointment_date, start_time, end_time, reason, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, (SELECT id FROM users WHERE email = $7))`,
      [
        patients[i].id,
        doctors[0].id,
        date,
        slots[i],
        end,
        i === 0 ? 'Follow-up visit' : i === 1 ? 'Annual check-up' : 'New symptoms',
        email,
      ]
    );
  }
  console.log(`seeded ${slots.length} demo appointments for ${date}`);
}

async function ensurePriceList() {
  const existing = await query('SELECT count(*)::int AS n FROM price_items');
  if (existing.rows[0].n > 0) {
    console.log(`price list already has ${existing.rows[0].n} item(s)`);
    return;
  }
  const items = [
    ['Consultation', 'consultation', 50],
    ['Follow-up consultation', 'consultation', 30],
    ['Wound suturing', 'procedure', 120],
    ['ECG', 'procedure', 60],
    ['CBC', 'test', 25],
    ['Rapid strep', 'test', 20],
    ['Throat culture', 'test', 35],
    ['Chest X-ray', 'test', 80],
    ['CRP', 'test', 22],
    ['Amoxicillin 500mg', 'medicine', 12],
    ['Ibuprofen 400mg', 'medicine', 6],
    ['Paracetamol 500mg', 'medicine', 4],
  ];
  for (const [name, category, price] of items) {
    await query(
      'INSERT INTO price_items (name, category, unit_price) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING',
      [name, category, price]
    );
  }
  console.log(`price list: ${items.length} item(s) added`);
}

async function seed() {
  await ensureAdmin();
  await ensureDoctorSchedules();
  await ensureDemoAppointments();
  await ensurePriceList();
  await pool.end();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
