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

// Each run gets its own identity for the patients it creates, so the script
// can be re-run against a database that already holds demo patients (and its
// own leftovers) without tripping duplicate detection.
const RUN = Date.now().toString(36).slice(-4);
const FIXTURE = {
  phone: `555-9${RUN.slice(0, 3)}`,
  altPhone: `555-8${RUN.slice(0, 3)}`,
  national_id: `ID-${RUN.toUpperCase()}`,
  email: `maria.${RUN}@example.com`,
  dob: `1991-03-${String((parseInt(RUN, 36) % 27) + 1).padStart(2, '0')}`,
};

const newPatient = (over = {}) => ({
  first_name: 'Maria',
  last_name: 'Garcia',
  date_of_birth: FIXTURE.dob,
  gender: 'female',
  phone: FIXTURE.phone,
  email: FIXTURE.email,
  address: '12 Oak St',
  emergency_contact_name: 'Carlos Garcia',
  emergency_contact_phone: '555-0101',
  national_id: FIXTURE.national_id,
  insurance_number: 'INS-5566',
  ...over,
});

async function main() {
  // --- auth ---
  let r = await req('POST', '/api/auth/login', {
    email: 'admin@clinic.local',
    password: 'Admin123!',
  });
  check('admin login', r.status === 200);

  // --- FR-1.1 create ---
  // Capture counts before this run creates anything so the search assertions
  // below are deltas — the database already holds demo patients.
  const before = {
    garcia: (await req('GET', '/api/patients?q=garcia')).data.patients.length,
    phone: (await req('GET', `/api/patients?q=${FIXTURE.phone}`)).data.patients
      .length,
    national: (await req('GET', `/api/patients?q=${FIXTURE.national_id}`)).data
      .patients.length,
  };

  r = await req('POST', '/api/patients', newPatient());
  const pid = r.data?.patient?.id;
  check('create patient', r.status === 201, `id=${pid}`);
  check('created patient has flags array', Array.isArray(r.data?.patient?.flags));

  // --- FR-1.5 duplicate detection ---
  r = await req('POST', '/api/patients', newPatient({ email: '', address: '' }));
  check(
    'duplicate blocked with candidate list',
    r.status === 409 && r.data?.duplicates?.length === 1,
    `got ${r.status}, dupes=${r.data?.duplicates?.length}`
  );

  r = await req('POST', '/api/patients', newPatient({ email: '', address: '', force: true }));
  check('force override creates anyway', r.status === 201);

  // same name + phone, different DOB -> still flagged
  r = await req('POST', '/api/patients', newPatient({ date_of_birth: '1985-01-01', email: '', address: '' }));
  check('name+phone match flagged', r.status === 409, `got ${r.status}`);

  // different person entirely -> allowed
  r = await req('POST', '/api/patients', newPatient({
    first_name: 'John', last_name: 'Smith', date_of_birth: '1979-06-15',
    phone: FIXTURE.altPhone, national_id: '', email: '', address: '',
  }));
  check('distinct patient allowed', r.status === 201, `got ${r.status}`);

  // --- FR-1.2 search ---
  r = await req('GET', '/api/patients?q=garcia');
  check('search by name', r.status === 200 && r.data.patients.length === before.garcia + 2,
    `count=${r.data?.patients?.length} expected=${before.garcia + 2}`);
  r = await req('GET', `/api/patients?q=${FIXTURE.phone}`);
  check('search by phone', r.status === 200 && r.data.patients.length === before.phone + 2,
    `count=${r.data?.patients?.length} expected=${before.phone + 2}`);
  r = await req('GET', `/api/patients?q=${FIXTURE.national_id}`);
  check('search by national ID', r.status === 200 && r.data.patients.length === before.national + 2,
    `count=${r.data?.patients?.length} expected=${before.national + 2}`);
  r = await req('GET', '/api/patients?q=zzzznomatch');
  check('no-match search returns empty', r.status === 200 && r.data.patients.length === 0);

  // --- detail ---
  r = await req('GET', `/api/patients/${pid}`);
  const version = r.data?.patient?.version;
  check('get detail', r.status === 200 && r.data.patient.first_name === 'Maria',
    `version=${version}`);

  // --- FR-1.4 flags ---
  r = await req('POST', `/api/patients/${pid}/flags`, {
    flag_type: 'allergy', label: 'Penicillin',
  });
  check('add allergy flag', r.status === 201, `flagId=${r.data?.flag?.id}`);
  r = await req('POST', `/api/patients/${pid}/flags`, {
    flag_type: 'vip', label: 'VIP patient',
  });
  check('add VIP flag', r.status === 201);
  r = await req('GET', `/api/patients/${pid}`);
  check('detail returns 2 flags', r.data.patient.flags.length === 2,
    `flags=${r.data.patient.flags?.length}`);
  r = await req('GET', '/api/patients?q=garcia');
  const listed = r.data.patients.find((p) => p.id === pid);
  check('list includes flags', listed?.flags?.length === 2);
  const flagId = r.data.patients.find((p) => p.id === pid).flags[0].id;
  r = await req('DELETE', `/api/patients/${pid}/flags/${flagId}`);
  check('remove flag', r.status === 200);
  r = await req('POST', `/api/patients/${pid}/flags`, { flag_type: 'bogus', label: 'x' });
  check('invalid flag type rejected', r.status === 400);

  // --- FR-1.2 edit + optimistic concurrency ---
  r = await req('PATCH', `/api/patients/${pid}`, { phone: '555-0199', version: 99 });
  check('stale edit -> 409', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/patients/${pid}`, { phone: '555-0199', version });
  check('current edit -> 200', r.status === 200 && r.data.patient.phone === '555-0199',
    `got ${r.status}`);
  r = await req('PATCH', `/api/patients/${pid}`, { phone: '555-0199', version: 1 });
  check('version bumped after edit (old version now 409)', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/patients/${pid}`, { date_of_birth: '2030-01-01', version: 1 });
  check('future DOB rejected', r.status === 400, `got ${r.status}`);

  // --- FR-1.6 soft delete: receptionist may NOT delete ---
  cookie = '';
  r = await req('POST', '/api/auth/login', { email: 'jane@clinic.local', password: 'Password123!' });
  check('doctor login', r.status === 200);
  r = await req('POST', '/api/patients', newPatient({ first_name: 'Ann', last_name: 'Lee', date_of_birth: '1999-03-03', phone: '555-0300', email: '', address: '' }));
  check('doctor cannot register patient', r.status === 403, `got ${r.status}`);
  r = await req('DELETE', `/api/patients/${pid}`);
  check('doctor cannot delete patient', r.status === 403, `got ${r.status}`);
  r = await req('GET', `/api/patients/${pid}`);
  check('doctor cannot view unassigned patient', r.status === 404);

  // --- admin soft delete ---
  cookie = '';
  r = await req('POST', '/api/auth/login', { email: 'admin@clinic.local', password: 'Admin123!' });
  r = await req('DELETE', `/api/patients/${pid}`);
  check('admin soft-delete', r.status === 200);
  r = await req('GET', `/api/patients/${pid}`);
  check('deleted patient -> 404', r.status === 404, `got ${r.status}`);
  r = await req('GET', '/api/patients?q=garcia');
  check('deleted excluded from search', r.data.patients.every((p) => p.id !== pid),
    `count=${r.data.patients?.length}`);
}

main().catch((e) => {
  console.error('SCRIPT ERROR', e);
  process.exit(1);
});
