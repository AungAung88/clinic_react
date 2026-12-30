import bcrypt from 'bcryptjs';
import { query, pool } from './pool.js';

const email = (process.env.ADMIN_EMAIL || 'admin@clinic.local').toLowerCase();
const demo = process.env.DEMO_SEED === 'true';
const password = process.env.ADMIN_PASSWORD || (demo ? 'Admin123!' : '');
if (!password || (!demo && password.length < 12)) {
  throw new Error('Set a strong ADMIN_PASSWORD (12+ characters), or explicitly enable DEMO_SEED for local development');
}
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
  console.log(`created admin user: ${email}`);
}

// Demo staff so a fresh database has someone to book with (FR-2.x, FR-6.1)
async function ensureStaff() {
  const staff = [
    ['jane@clinic.local', 'Password123!', 'Dr. Jane Doe', 'doctor'],
    ['doc2@clinic.local', 'Password123!', 'Dr. Sam Lee', 'doctor'],
    ['rec@clinic.local', 'Password123!', 'Rita Reception', 'receptionist'],
  ];
  let created = 0;
  for (const [addr, pw, name, role] of staff) {
    const existing = await query('SELECT id FROM users WHERE email = $1', [addr]);
    if (existing.rows.length > 0) continue;
    const passwordHash = await bcrypt.hash(pw, 10);
    await query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)`,
      [addr, passwordHash, name, role]
    );
    created++;
  }
  if (created > 0) console.log(`staff: ${created} user(s) added`);
}

// Demo patients so the calendar, timeline and billing screens have data
async function ensureDemoPatients() {
  const { rows: countRows } = await query('SELECT count(*)::int AS n FROM patients');
  if (countRows[0].n > 0) return;

  const patients = [
    {
      first_name: 'Maria',
      last_name: 'Garcia',
      date_of_birth: '1990-05-14',
      gender: 'female',
      phone: '555-0100',
      email: 'maria@example.com',
      address: '12 Oak St',
      insurance_number: 'INS-5566',
    },
    {
      first_name: 'John',
      last_name: 'Smith',
      date_of_birth: '1978-11-02',
      gender: 'male',
      phone: '555-0200',
      email: 'john@example.com',
      address: '48 Pine Ave',
      insurance_number: 'INS-7788',
    },
    {
      first_name: 'Lucia',
      last_name: 'Nguyen',
      date_of_birth: '1995-08-20',
      gender: 'female',
      phone: '555-0400',
      email: 'lucia@example.com',
      address: '7 River Rd',
      insurance_number: 'INS-9911',
    },
  ];

  let luciaId = null;
  for (const p of patients) {
    const res = await query(
      `INSERT INTO patients (first_name, last_name, date_of_birth, gender, phone, email, address, insurance_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        p.first_name,
        p.last_name,
        p.date_of_birth,
        p.gender,
        p.phone,
        p.email,
        p.address,
        p.insurance_number,
      ]
    );
    if (p.last_name === 'Nguyen') luciaId = res.rows[0].id;
  }

  // FR-1.4 flag on Lucia
  if (luciaId) {
    await query(
      `INSERT INTO patient_flags (patient_id, flag_type, label)
       VALUES ($1, 'allergy', 'Shellfish Allergy')`,
      [luciaId]
    );
  }
  console.log(`demo patients: ${patients.length} added`);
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
  if (demo) {
    await ensureStaff();
    await ensureDemoPatients();
    await ensureDoctorSchedules();
    await ensureDemoAppointments();
  }
  await ensurePriceList();
  await pool.end();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
