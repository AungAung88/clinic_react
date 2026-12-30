import assert from 'node:assert/strict';
const base = process.env.BASE_URL;
if (!base) throw new Error('Run through the test runner');
async function call(method, path, cookie = '', body) {
  const res = await fetch(base + path, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], data: await res.json().catch(() => ({})) };
}
async function login(email, password) {
  const r = await call('POST', '/api/auth/login', '', { email, password });
  assert.equal(r.status, 200);
  return r.cookie;
}
function check(name, condition) { assert.ok(condition, name); console.log('PASS  ' + name); }
const admin = await login('admin@clinic.local', 'Admin123!');
const jane = await login('jane@clinic.local', 'Password123!');
const rec = await login('rec@clinic.local', 'Password123!');
const users = (await call('GET', '/api/users', admin)).data.users;
const doc = users.find(u => u.email === 'jane@clinic.local');
const other = users.find(u => u.email === 'doc2@clinic.local');
const patient = (await call('GET', '/api/patients', admin)).data.patients[0];
const registered = await call('POST', '/api/patients', admin, {
  first_name: 'Test', last_name: 'Book', date_of_birth: '1990-01-01',
  father_name: 'Example', book_number: 'SECURITY-BOOK-001',
});
assert.equal(registered.status, 201);
check('book number is searchable', (await call('GET', '/api/patients?q=SECURITY-BOOK-001', admin)).data.patients.some(p => p.id === registered.data.patient.id));
const date = new Date();
date.setUTCDate(date.getUTCDate() + 14);
while (date.getUTCDay() !== 1) date.setUTCDate(date.getUTCDate() + 1);
const day = date.toISOString().slice(0, 10);
const booking = { patient_id: patient.id, doctor_id: doc.id, appointment_date: day, start_time: '13:00' };
const bookings = await Promise.all([1, 2].map(() => call('POST', '/api/appointments', admin, booking)));
check('concurrent bookings serialize', bookings.map(r => r.status).sort().join() === '201,409');
const impersonation = await call('POST', '/api/visits', jane, {
  patient_id: patient.id, doctor_id: other.id, visit_date: day,
});
check('doctor cannot impersonate another doctor', impersonation.status === 403);
check('reception cannot read clinical records', (await call('GET', '/api/visits', rec)).status === 403);
check('doctor cannot read billing', (await call('GET', '/api/billing/invoices', jane)).status === 403);
const invoice = await call('POST', '/api/billing/invoices', admin, {
  patient_id: patient.id, items: [{ description: 'Test', category: 'other', quantity: 1, unit_price: 100 }],
});
assert.equal(invoice.status, 201);
const payments = await Promise.all([1, 2].map(() => call('POST', '/api/billing/invoices/' + invoice.data.invoice.id + '/payments', admin, { amount: 60, method: 'cash' })));
check('concurrent overpayment rejected', payments.map(r => r.status).sort().join() === '201,400');
const logout = await call('POST', '/api/auth/logout', jane);
check('logout succeeds', logout.status === 200);
check('logged-out token rejected', (await call('GET', '/api/auth/me', jane)).status === 401);
const email = 'session-test@clinic.local';
const created = await call('POST', '/api/users', admin, { email, password: 'TestingPass123!', full_name: 'Session Test', role: 'doctor' });
assert.equal(created.status, 201);
const session = await login(email, 'TestingPass123!');
assert.equal((await call('POST', '/api/users/' + created.data.user.id + '/reset-password', admin, { password: 'NewTestingPass123!' })).status, 200);
check('password reset revokes existing session', (await call('GET', '/api/auth/me', session)).status === 401);
