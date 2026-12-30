const BASE = process.env.BASE_URL || 'http://localhost:3001';
let cookie = '';

async function req(method, path, body, rawBody, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: rawBody ?? (body ? JSON.stringify(body) : undefined),
  });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const data = await res.json().catch(() => null);
  return { status: res.status, data, res };
}

const check = (name, cond, extra = '') =>
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function login(email, password) {
  cookie = '';
  return req('POST', '/api/auth/login', { email, password });
}

async function main() {
  // --- setup ---
  let r = await login('admin@clinic.local', 'Admin123!');
  check('admin login', r.status === 200);

  const users = (await req('GET', '/api/users')).data.users;
  const jane = users.find((u) => u.full_name.includes('Jane'));
  const doc2 = users.find((u) => u.full_name.includes('Sam'));
  const rec = users.find((u) => u.role === 'receptionist');
  check('users available', !!jane && !!doc2 && !!rec,
    `jane=${jane?.id} doc2=${doc2?.id} rec=${rec?.id}`);

  // previous milestone's cleanup may have deactivated them — reactivate
  for (const u of [doc2, rec]) {
    if (u && !u.is_active) {
      await req('PATCH', `/api/users/${u.id}`, { is_active: true, version: u.version });
    }
  }

  const patients = (await req('GET', '/api/patients')).data.patients;
  const lucia = patients.find((p) => p.last_name === 'Nguyen');
  check('patient available', !!lucia, `id=${lucia?.id}`);

  const today = todayISO();

  // --- FR-3.1 create visit with prescriptions + tests (admin books for jane) ---
  r = await req('POST', '/api/visits', {
    patient_id: lucia.id,
    doctor_id: jane.id,
    appointment_id: null,
    visit_date: today,
    chief_complaint: 'Sore throat',
    symptoms: 'Fever 38.2C, dry cough',
    diagnosis: 'Pharyngitis',
    vitals: { temp_c: 38.2, bp: '120/80', pulse: 88 },
    notes: 'Rest and fluids',
    prescriptions: [
      { drug: 'Amoxicillin', dosage: '500mg', frequency: '3x daily', duration: '7 days' },
      { drug: 'Paracetamol', dosage: '500mg', frequency: 'as needed', duration: '5 days' },
    ],
    tests: [{ test_name: 'Throat culture' }, { test_name: 'CBC' }],
  });
  const visit = r.data?.visit;
  check('create visit with children', r.status === 201, `id=${visit?.id}`);
  check('prescriptions saved', visit?.prescriptions?.length === 2,
    `count=${visit?.prescriptions?.length}`);
  check('test orders saved', visit?.test_orders?.length === 2,
    `count=${visit?.test_orders?.length}`);
  check('vitals round-trip JSON', visit?.vitals?.temp_c === 38.2);
  check('names joined', !!visit?.patient_name && !!visit?.doctor_name,
    `${visit?.patient_name} / ${visit?.doctor_name}`);

  // --- validation ---
  r = await req('POST', '/api/visits', { patient_id: lucia.id, visit_date: 'nope' });
  check('bad date -> 400', r.status === 400, `got ${r.status}`);
  r = await req('POST', '/api/visits', { visit_date: today });
  check('missing patient -> 400', r.status === 400, `got ${r.status}`);
  r = await req('POST', '/api/visits', { patient_id: 999999, visit_date: today });
  check('unknown patient -> 404', r.status === 404, `got ${r.status}`);

  // --- list + detail ---
  r = await req('GET', `/api/visits?patient_id=${lucia.id}`);
  check('list visits for patient', r.status === 200 && r.data.visits.length >= 1,
    `count=${r.data.visits?.length}`);
  r = await req('GET', `/api/visits/${visit.id}`);
  check('detail returns children', r.data?.visit?.prescriptions?.length === 2 &&
    r.data?.visit?.test_orders?.length === 2);
  r = await req('GET', '/api/visits/999999');
  check('unknown visit -> 404', r.status === 404, `got ${r.status}`);

  // --- FR-3.1 optimistic concurrency ---
  r = await req('PATCH', `/api/visits/${visit.id}`, {
    diagnosis: 'Viral pharyngitis', version: 99,
  });
  check('stale edit -> 409', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/visits/${visit.id}`, {
    diagnosis: 'Viral pharyngitis', version: visit.version,
  });
  check('edit ok', r.status === 200 && r.data.visit.diagnosis === 'Viral pharyngitis',
    `got ${r.status}`);
  r = await req('PATCH', `/api/visits/${visit.id}`, {
    diagnosis: 'x', version: visit.version,
  });
  check('version bumped after edit', r.status === 409, `got ${r.status}`);
  const v2 = r = (await req('GET', `/api/visits/${visit.id}`)).data.visit;
  check('fresh version fetched', v2.version === 2, `v=${v2.version}`);

  // --- FR-3.2 prescriptions add/remove ---
  r = await req('POST', `/api/visits/${visit.id}/prescriptions`, {
    drug: 'Ibuprofen', dosage: '400mg', frequency: '3x daily', duration: '3 days',
  });
  const rxId = r.data?.prescription?.id;
  check('add prescription', r.status === 201, `id=${rxId}`);
  r = await req('POST', `/api/visits/${visit.id}/prescriptions`, {});
  check('prescription without drug -> 400', r.status === 400, `got ${r.status}`);
  r = await req('DELETE', `/api/visits/${visit.id}/prescriptions/${rxId}`);
  check('remove prescription', r.status === 200, `got ${r.status}`);
  r = await req('DELETE', `/api/visits/${visit.id}/prescriptions/${rxId}`);
  check('removing again -> 404', r.status === 404, `got ${r.status}`);

  // --- FR-3.3 test orders + results ---
  const tests = (await req('GET', `/api/visits/${visit.id}`)).data.visit.test_orders;
  const throat = tests.find((t) => t.test_name === 'Throat culture');
  r = await req('POST', `/api/visits/${visit.id}/tests`, { test_name: 'Rapid strep' });
  check('add test order', r.status === 201, `id=${r.data?.test_order?.id}`);
  check('new test starts ordered', r.data?.test_order?.status === 'ordered');

  r = await req('POST', `/api/visits/${visit.id}/tests/${throat.id}/result`, {});
  check('result without text/file -> 400', r.status === 400, `got ${r.status}`);

  r = await req('POST', `/api/visits/${visit.id}/tests/${throat.id}/result`,
    { result_text: 'No growth at 48h' });
  check('record text result', r.status === 200 &&
    r.data.test_order.status === 'resulted', `got ${r.status}`);

  // multipart result with attachment (Node FormData/Blob)
  const blob = new Blob(['%PDF-1.7 fake pdf bytes'], { type: 'application/pdf' });
  const form = new FormData();
  form.append('result_text', 'Hemoglobin low');
  form.append('attachment', blob, 'cbc-result.pdf');
  r = await req('POST', `/api/visits/${visit.id}/tests/${tests[1].id}/result`, null, form);
  const withFile = r.data?.test_order;
  check('multipart result with attachment', r.status === 200 &&
    withFile?.attachment_name === 'cbc-result.pdf', `got ${r.status}`);

  const dl = await fetch(`${BASE}/api/visits/${visit.id}/tests/${tests[1].id}/attachment`,
    { headers: { Cookie: cookie } });
  const dlText = await dl.text();
  check('download attachment', dl.status === 200 && dlText.includes('fake pdf bytes'),
    `got ${dl.status}`);

  const badBlob = new Blob(['x'], { type: 'application/x-msdownload' });
  const badForm = new FormData();
  badForm.append('attachment', badBlob, 'evil.exe');
  r = await req('POST', `/api/visits/${visit.id}/tests/${tests[1].id}/result`, null, badForm);
  check('disallowed file type -> 400', r.status === 400, `got ${r.status}`);

  // --- role checks ---
  await login('rec@clinic.local', 'Password123!');
  r = await req('POST', '/api/visits', { patient_id: lucia.id, visit_date: today });
  check('receptionist cannot create visit', r.status === 403, `got ${r.status}`);
  r = await req('GET', `/api/visits/${visit.id}`);
  check('receptionist cannot read clinical visit', r.status === 403, `got ${r.status}`);

  await login('jane@clinic.local', 'Password123!');
  r = await req('POST', '/api/visits', {
    patient_id: lucia.id, visit_date: today, chief_complaint: 'Follow-up',
  });
  const janeVisit = r.data?.visit;
  check('doctor creates own visit (doctor defaults to self)', r.status === 201,
    `id=${janeVisit?.id} doctor=${janeVisit?.doctor_id}`);

  // jane tries to edit doc2's... first make a visit for doc2 via admin
  await login('admin@clinic.local', 'Admin123!');
  r = await req('POST', '/api/visits', {
    patient_id: lucia.id, doctor_id: doc2.id, visit_date: today,
  });
  const doc2Visit = r.data?.visit;

  await login('jane@clinic.local', 'Password123!');
  r = await req('PATCH', `/api/visits/${doc2Visit.id}`, { notes: 'hacked', version: 1 });
  check("doctor can't edit another doctor's visit", r.status === 403, `got ${r.status}`);
  r = await req('POST', `/api/visits/${doc2Visit.id}/prescriptions`, { drug: 'X' });
  check("doctor can't add rx to another's visit", r.status === 403, `got ${r.status}`);
  r = await req('PATCH', `/api/visits/${janeVisit.id}`, {
    notes: 'my own note', version: janeVisit.version,
  });
  check('doctor edits own visit', r.status === 200, `got ${r.status}`);

  // doc2 reads: no restriction on reads
  await login('doc2@clinic.local', 'Password123!');
  r = await req('GET', `/api/visits/${visit.id}`);
  check('other doctor cannot read visit', r.status === 403, `got ${r.status}`);
}

main().catch((e) => {
  console.error('SCRIPT ERROR', e);
  process.exit(1);
});
