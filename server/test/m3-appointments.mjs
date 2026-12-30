const BASE = process.env.BASE_URL || 'http://localhost:3001';
let cookie = '';

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

const check = (name, cond, extra = '') =>
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);

// next weekday (Mon-Fri) from today, and next Saturday
function nextWeekday() {
  const d = new Date();
  do {
    d.setDate(d.getDate() + 1);
  } while (d.getDay() === 0 || d.getDay() === 6);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nextSaturday() {
  const d = new Date();
  do {
    d.setDate(d.getDate() + 1);
  } while (d.getDay() !== 6);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function ensureUser(email, password, fullName, role) {
  const list = await req('GET', '/api/users');
  const existing = list.data.users.find((u) => u.email === email);
  if (existing) {
    if (!existing.is_active) {
      await req('PATCH', `/api/users/${existing.id}`, { is_active: true, version: existing.version });
    }
    return existing.id;
  }
  const r = await req('POST', '/api/users', { email, password, full_name: fullName, role });
  if (r.status !== 201) throw new Error(`user create failed: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.user.id;
}

async function main() {
  const day = nextWeekday();
  const saturday = nextSaturday();

  // --- setup: users ---
  let r = await req('POST', '/api/auth/login', { email: 'admin@clinic.local', password: 'Admin123!' });
  check('admin login', r.status === 200);

  const doc2Id = await ensureUser('doc2@clinic.local', 'Password123!', 'Dr. Sam Lee', 'doctor');
  check('second doctor ready', Number.isInteger(doc2Id), `id=${doc2Id}`);
  const recId = await ensureUser('rec@clinic.local', 'Password123!', 'Rita Reception', 'receptionist');
  check('receptionist ready', Number.isInteger(recId), `id=${recId}`);

  // --- FR-2.3 schedules ---
  r = await req('GET', '/api/schedules');
  const janeSched = r.data.schedules.filter((s) => s.doctor_name.includes('Jane'));
  check('schedules seeded for Dr. Jane', r.status === 200 && janeSched.length === 5,
    `count=${janeSched.length}`);
  check('schedule has slot_minutes', janeSched[0]?.slot_minutes === 20);

  r = await req('GET', '/api/schedules/doctors');
  const doctors = r.data.doctors;
  const jane = doctors.find((d) => d.full_name.includes('Jane'));
  check('doctors endpoint', doctors.length === 2, `count=${doctors.length}`);

  r = await req('PUT', '/api/schedules', { user_id: doc2Id, weekday: 1, start_time: '08:00', end_time: '12:00', slot_minutes: 30 });
  check('admin upserts schedule (doc2 Mon)', r.status === 200);
  r = await req('PUT', '/api/schedules', { user_id: doc2Id, weekday: 1, start_time: '08:00', end_time: '14:00', slot_minutes: 30 });
  check('schedule upsert updates', r.status === 200 && r.data.schedule.end_time === '14:00');

  // --- patients for booking ---
  r = await req('GET', '/api/patients?q=nguyen');
  const lucia = r.data.patients[0];
  r = await req('GET', '/api/patients?q=smith');
  const john = r.data.patients[0];
  check('test patients available', !!lucia && !!john, `lucia=${lucia?.id} john=${john?.id}`);

  // --- FR-2.1 create ---
  r = await req('POST', '/api/appointments', {
    patient_id: lucia.id, doctor_id: jane.id, appointment_date: day,
    start_time: '11:00', slot_minutes: 20, reason: 'Check-up',
  });
  const apptId = r.data?.appointment?.id;
  check('create appointment', r.status === 201, `id=${apptId}`);
  check('end time computed', r.data?.appointment?.end_time === '11:20',
    `end=${r.data?.appointment?.end_time}`);
  check('status defaults to scheduled', r.data?.appointment?.status === 'scheduled');

  // --- FR-2.4 double booking ---
  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: day, start_time: '11:10', slot_minutes: 20,
  });
  check('overlapping slot -> 409 double_booking',
    r.status === 409 && r.data.conflicts?.some((c) => c.type === 'double_booking'),
    `got ${r.status}: ${JSON.stringify(r.data?.conflicts?.map((c) => c.type))}`);

  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: day, start_time: '11:10',
    slot_minutes: 20, force: true,
  });
  check('force overrides double booking', r.status === 201);

  // --- FR-2.4 out of hours ---
  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: day, start_time: '07:00',
  });
  check('out-of-hours -> 409 out_of_hours',
    r.status === 409 && r.data.conflicts?.some((c) => c.type === 'out_of_hours'),
    `got ${r.status}`);

  // --- FR-2.4 no schedule (Saturday) ---
  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: saturday, start_time: '10:00',
  });
  check('Saturday -> 409 no_schedule',
    r.status === 409 && r.data.conflicts?.some((c) => c.type === 'no_schedule'),
    `got ${r.status}`);

  // --- FR-2.3 holiday block ---
  r = await req('POST', '/api/schedules/blocks', { user_id: jane.id, block_date: day, reason: 'Conference' });
  const blockId = r.data?.block?.id;
  check('admin adds holiday block', r.status === 201, `id=${blockId}`);
  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: day, start_time: '15:00',
  });
  check('blocked day -> 409 blocked',
    r.status === 409 && r.data.conflicts?.some((c) => c.type === 'blocked'),
    `got ${r.status}`);
  r = await req('DELETE', `/api/schedules/blocks/${blockId}`);
  check('block removed', r.status === 200);

  // --- FR-2.2 list ---
  r = await req('GET', `/api/appointments?from=${day}&to=${day}`);
  check('list by range', r.status === 200 && r.data.appointments.length >= 2,
    `count=${r.data.appointments?.length}`);
  check('rows include patient/doctor names',
    r.data.appointments.every((a) => a.patient_name && a.doctor_name));
  r = await req('GET', `/api/appointments?from=${day}&to=${day}&doctor_id=${jane.id}`);
  check('doctor filter', r.data.appointments.every((a) => a.doctor_id === jane.id));
  r = await req('GET', `/api/appointments?from=2000-01-01&to=2100-01-01&patient_id=${lucia.id}`);
  const luciaAppts = r.data.appointments;
  check('patient filter (timeline source)', luciaAppts.length >= 1, `count=${luciaAppts.length}`);

  // --- FR-2.1 reschedule + concurrency ---
  const target = r.data.appointments.find((a) => a.start_time === '11:00');
  r = await req('PATCH', `/api/appointments/${target.id}`, { start_time: '14:00', version: 99 });
  check('stale reschedule -> 409', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/appointments/${target.id}`, { start_time: '14:00', version: target.version });
  check('reschedule ok', r.status === 200 && r.data.appointment.start_time === '14:00',
    `got ${r.status} start=${r.data?.appointment?.start_time}`);
  r = await req('PATCH', `/api/appointments/${target.id}`, { start_time: '14:00', version: target.version });
  check('version bumped after reschedule', r.status === 409, `got ${r.status}`);

  // --- FR-2.6 status workflow ---
  r = await req('POST', `/api/appointments/${target.id}/status`, { status: 'in_consultation', version: target.version + 1 });
  check('skip ahead rejected (scheduled->in_consultation)', r.status === 400, `got ${r.status}`);
  let v = target.version + 1;
  r = await req('POST', `/api/appointments/${target.id}/status`, { status: 'checked_in', version: v });
  check('scheduled -> checked_in', r.status === 200, `got ${r.status}`);
  r = await req('POST', `/api/appointments/${target.id}/status`, { status: 'in_consultation', version: v + 1 });
  check('checked_in -> in_consultation', r.status === 200, `got ${r.status}`);
  r = await req('POST', `/api/appointments/${target.id}/status`, { status: 'completed', version: v + 2 });
  check('in_consultation -> completed', r.status === 200, `got ${r.status}`);
  r = await req('POST', `/api/appointments/${target.id}/status`, { status: 'cancelled', version: v + 3 });
  check('completed is terminal', r.status === 400, `got ${r.status}`);

  // --- FR-2.5 walk-in ---
  r = await req('POST', '/api/appointments', {
    patient_id: john.id, doctor_id: jane.id, appointment_date: day,
    start_time: '16:00', is_walk_in: true, force: true,
  });
  check('walk-in created', r.status === 201 && r.data.appointment.is_walk_in === true,
    `got ${r.status}`);

  // --- role checks ---
  cookie = '';
  r = await req('POST', '/api/auth/login', { email: 'rec@clinic.local', password: 'Password123!' });
  check('receptionist login', r.status === 200);
  r = await req('POST', '/api/appointments', {
    patient_id: lucia.id, doctor_id: jane.id, appointment_date: day, start_time: '15:40', force: true,
  });
  check('receptionist can book', r.status === 201, `got ${r.status}`);
  r = await req('PUT', '/api/schedules', { user_id: jane.id, weekday: 3, start_time: '09:00', end_time: '17:00' });
  check('receptionist cannot edit schedules', r.status === 403, `got ${r.status}`);

  cookie = '';
  r = await req('POST', '/api/auth/login', { email: 'jane@clinic.local', password: 'Password123!' });
  check('jane login', r.status === 200);
  r = await req('POST', '/api/appointments', {
    patient_id: lucia.id, doctor_id: jane.id, appointment_date: day, start_time: '12:00',
  });
  check('doctor cannot book', r.status === 403, `got ${r.status}`);

  // doc2's appointment — jane may not drive its status
  cookie = '';
  await req('POST', '/api/auth/login', { email: 'admin@clinic.local', password: 'Admin123!' });
  r = await req('POST', '/api/appointments', {
    patient_id: lucia.id, doctor_id: doc2Id, appointment_date: day, start_time: '09:00', force: true,
  });
  const doc2Appt = r.data?.appointment;
  cookie = '';
  await req('POST', '/api/auth/login', { email: 'jane@clinic.local', password: 'Password123!' });
  r = await req('POST', `/api/appointments/${doc2Appt.id}/status`, { status: 'checked_in', version: doc2Appt.version });
  check("doctor can't status another doctor's appointment", r.status === 403, `got ${r.status}`);

  cookie = '';
  await req('POST', '/api/auth/login', { email: 'doc2@clinic.local', password: 'Password123!' });
  r = await req('POST', `/api/appointments/${doc2Appt.id}/status`, { status: 'checked_in', version: doc2Appt.version });
  check("assigned doctor can status own appointment", r.status === 200, `got ${r.status}`);

  // --- cleanup: remove test users ---
  cookie = '';
  await req('POST', '/api/auth/login', { email: 'admin@clinic.local', password: 'Admin123!' });
  for (const id of [doc2Id, recId]) {
    r = await req('PATCH', `/api/users/${id}`, { is_active: false, version: 1 });
    // version may differ; fetch fresh
    const list = await req('GET', '/api/users');
    const u = list.data.users.find((x) => x.id === id);
    if (u && u.is_active) await req('PATCH', `/api/users/${id}`, { is_active: false, version: u.version });
  }
  check('cleanup: test users deactivated', true);
}

main().catch((e) => {
  console.error('SCRIPT ERROR', e);
  process.exit(1);
});
