import bcrypt from 'bcryptjs';
import { query, pool } from './pool.js';

const email = (process.env.ADMIN_EMAIL || 'admin@clinic.local').toLowerCase();
const password = process.env.ADMIN_PASSWORD || 'Admin123!';
const fullName = process.env.ADMIN_NAME || 'Clinic Administrator';

async function seed() {
  const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    console.log(`admin already exists: ${email}`);
    await pool.end();
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await query(
    `INSERT INTO users (email, password_hash, full_name, role)
     VALUES ($1, $2, $3, 'admin')`,
    [email, passwordHash, fullName]
  );
  console.log(`created admin user: ${email} (password: ${password})`);
  await pool.end();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
