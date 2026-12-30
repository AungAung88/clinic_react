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
  return { status: res.status, data, res };
}

const check = (name, cond, extra = '') =>
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);

async function login(email, password) {
  cookie = '';
  return req('POST', '/api/auth/login', { email, password });
}

function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main() {
  let r = await login('admin@clinic.local', 'Admin123!');
  check('admin login', r.status === 200);

  // --- FR-5.1 dashboard ---
  r = await req('GET', '/api/reports/dashboard');
  const d = r.data;
  check('dashboard returns stats', r.status === 200 && typeof d?.appointments_today === 'number',
    `appts=${d?.appointments_today}`);
  check('dashboard: checked-in metric', typeof d?.in_clinic === 'number', `in_clinic=${d?.in_clinic}`);
  check('dashboard: revenue today', /^\d+\.\d{2}$/.test(d?.revenue_today ?? ''),
    `revenue=${d?.revenue_today}`);
  check('dashboard: pending follow-ups', typeof d?.pending_followups === 'number',
    `pending=${d?.pending_followups}`);
  check('dashboard: today appointment list',
    Array.isArray(d?.todays_appointments) && d.todays_appointments.every((a) => a.patient_name && a.doctor_name),
    `count=${d?.todays_appointments?.length}`);
  check('dashboard: visits today', typeof d?.visits_today === 'number', `visits=${d?.visits_today}`);

  // --- FR-5.2 summary ---
  const from = fmtDate(new Date(Date.now() - 30 * 86400000));
  const to = fmtDate(new Date(Date.now() + 30 * 86400000));
  r = await req('GET', `/api/reports/summary?from=${from}&to=${to}`);
  const reps = r.data?.reports;
  check('summary returns 4 reports', r.status === 200 && reps &&
    Object.keys(reps).length === 4, `keys=${reps ? Object.keys(reps).join(',') : '-'}`);
  check('appointments by status has rows+total',
    Array.isArray(reps?.appointments_by_status?.rows) &&
    !!reps?.appointments_by_status?.total_row,
    `rows=${reps?.appointments_by_status?.rows?.length}`);
  check('revenue report has methods + daily series',
    Array.isArray(reps?.revenue?.rows) && Array.isArray(reps?.revenue?.extra?.by_day),
    `total=${reps?.revenue?.extra?.total} days=${reps?.revenue?.extra?.by_day?.length}`);
  check('patient visits report', Array.isArray(reps?.patient_visits?.rows),
    `total=${reps?.patient_visits?.extra?.total}`);
  check('doctor workload report',
    Array.isArray(reps?.doctor_workload?.rows) && reps.doctor_workload.rows.length >= 1,
    `doctors=${reps?.doctor_workload?.rows?.map((x) => x.doctor).join(', ')}`);

  r = await req('GET', `/api/reports/summary?from=${to}&to=${from}`);
  check('reversed range -> 400', r.status === 400, `got ${r.status}`);
  r = await req('GET', '/api/reports/summary?from=nope&to=nope');
  check('bad date -> 400', r.status === 400, `got ${r.status}`);

  // --- FR-5.3 exports ---
  let res = await fetch(`${BASE}/api/reports/export?type=revenue&from=${from}&to=${to}&format=csv`,
    { headers: { Cookie: cookie } });
  let text = await res.text();
  check('CSV export', res.status === 200 &&
    (res.headers.get('content-type') || '').includes('text/csv') &&
    text.includes('Method'), `type=${res.headers.get('content-type')}`);
  // response.text() strips the BOM, so check raw bytes instead
  const csvBuf = Buffer.from(await (await fetch(
    `${BASE}/api/reports/export?type=revenue&from=${from}&to=${to}&format=csv`,
    { headers: { Cookie: cookie } }
  )).arrayBuffer());
  check('CSV has BOM for Excel', csvBuf.subarray(0, 3).toString('hex') === 'efbbbf');
  check('CSV has content-disposition filename',
    (res.headers.get('content-disposition') || '').includes('revenue'),
    res.headers.get('content-disposition'));

  res = await fetch(`${BASE}/api/reports/export?type=doctor_workload&from=${from}&to=${to}&format=pdf`,
    { headers: { Cookie: cookie } });
  const buf = Buffer.from(await res.arrayBuffer());
  check('PDF export', res.status === 200 && buf.subarray(0, 5).toString() === '%PDF-',
    `bytes=${buf.length}`);

  res = await fetch(`${BASE}/api/reports/export?type=bogus&from=${from}&to=${to}&format=csv`,
    { headers: { Cookie: cookie } });
  check('unknown report type -> 400', res.status === 400, `got ${res.status}`);

  // --- FR-6.3 audit log ---
  r = await req('GET', '/api/audit?limit=50');
  const entries = r.data?.entries ?? [];
  check('audit list (admin)', r.status === 200 && entries.length > 0, `count=${entries.length}`);
  check('audit rows join user names', entries.some((e) => e.user_name),
    `sample=${entries[0]?.action} by ${entries[0]?.user_name}`);
  check('audit details are JSON objects',
    entries.every((e) => e.details === null || typeof e.details === 'object'));

  r = await req('GET', '/api/audit?action=payment');
  check('audit action filter', r.status === 200 &&
    r.data.entries.every((e) => e.action.includes('payment')),
    `count=${r.data?.entries?.length}`);

  r = await req('GET', `/api/audit?from=${fmtDate(new Date())}&to=${fmtDate(new Date())}`);
  check('audit date filter', r.status === 200, `count=${r.data?.entries?.length}`);

  r = await req('GET', '/api/audit/filters');
  check('audit filter options', r.status === 200 &&
    Array.isArray(r.data.actions) && Array.isArray(r.data.users) &&
    r.data.actions.length > 0, `actions=${r.data?.actions?.length}`);

  // --- FR-6.2 settings ---
  r = await req('GET', '/api/settings');
  check('settings readable', r.status === 200 && typeof r.data?.settings?.name === 'string',
    `name=${r.data?.settings?.name}`);

  r = await req('PUT', '/api/settings', { name: '' });
  check('settings without name -> 400', r.status === 400, `got ${r.status}`);

  r = await req('PUT', '/api/settings', {
    name: 'Sunrise Family Clinic',
    phone: '555-0100',
    email: 'front@sunrise.clinic',
    address: '12 Harbor Road',
    working_hours: 'Mon–Fri 09:00–17:00',
  });
  check('admin updates settings', r.status === 200 &&
    r.data.settings.name === 'Sunrise Family Clinic', `got ${r.status}`);

  r = await req('GET', '/api/settings');
  check('settings persisted', r.data?.settings?.phone === '555-0100' &&
    r.data?.settings?.working_hours === 'Mon–Fri 09:00–17:00');

  // --- roles ---
  await login('rec@clinic.local', 'Password123!');
  r = await req('GET', '/api/reports/dashboard');
  check('receptionist can read dashboard', r.status === 200, `got ${r.status}`);
  r = await req('GET', `/api/reports/summary?from=${from}&to=${to}`);
  check('receptionist cannot run reports -> 403', r.status === 403, `got ${r.status}`);
  res = await fetch(`${BASE}/api/reports/export?type=revenue&from=${from}&to=${to}&format=csv`,
    { headers: { Cookie: cookie } });
  check('receptionist cannot export -> 403', res.status === 403, `got ${res.status}`);
  r = await req('GET', '/api/audit');
  check('receptionist cannot read audit -> 403', r.status === 403, `got ${r.status}`);
  r = await req('PUT', '/api/settings', { name: 'Hacked' });
  check('receptionist cannot edit settings -> 403', r.status === 403, `got ${r.status}`);
  r = await req('GET', '/api/settings');
  check('receptionist can read settings', r.status === 200, `got ${r.status}`);

  await login('jane@clinic.local', 'Password123!');
  r = await req('GET', `/api/reports/summary?from=${from}&to=${to}`);
  check('doctor cannot run reports -> 403', r.status === 403, `got ${r.status}`);
}

main().catch((e) => {
  console.error('SCRIPT ERROR', e);
  process.exit(1);
});
