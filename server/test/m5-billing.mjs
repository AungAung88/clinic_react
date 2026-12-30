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

async function login(email, password) {
  cookie = '';
  return req('POST', '/api/auth/login', { email, password });
}

async function main() {
  let r = await login('admin@clinic.local', 'Admin123!');
  check('admin login', r.status === 200);

  // --- FR-4.2 price list ---
  r = await req('GET', '/api/billing/price-list');
  const prices = r.data?.price_items ?? [];
  check('seeded price list', r.status === 200 && prices.length >= 12, `count=${prices.length}`);
  check('price has category+version',
    prices[0]?.category && Number.isInteger(prices[0]?.version));

  r = await req('POST', '/api/billing/price-list', {
    name: 'Doppler scan', category: 'procedure', unit_price: 95,
  });
  const item = r.data?.price_item;
  check('admin creates price item', r.status === 201, `id=${item?.id}`);

  r = await req('PATCH', `/api/billing/price-list/${item.id}`, { unit_price: 110, version: 99 });
  check('stale price edit -> 409', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/billing/price-list/${item.id}`, { unit_price: 110, version: item.version });
  check('price edit ok', r.status === 200 && r.data.price_item.unit_price === '110.00',
    `got ${r.status} price=${r.data?.price_item?.unit_price}`);
  r = await req('DELETE', `/api/billing/price-list/${item.id}`);
  check('admin deactivates price item', r.status === 200);
  r = await req('GET', '/api/billing/price-list');
  check('deactivated hidden by default', !r.data.price_items.some((p) => p.id === item.id));

  // --- FR-4.1 suggest items from a visit ---
  const patients = (await req('GET', '/api/patients')).data.patients;
  const lucia = patients.find((p) => p.last_name === 'Nguyen');
  const john = patients.find((p) => p.last_name === 'Smith');

  const visits = (await req('GET', `/api/visits?patient_id=${lucia.id}`)).data.visits;
  const visitWithKids = visits.find((v) => v.chief_complaint === 'Sore throat') || visits[0];
  r = await req('GET', `/api/billing/suggest?visit_id=${visitWithKids.id}`);
  const suggested = r.data?.items ?? [];
  check('suggest returns consultation', r.status === 200 &&
    suggested.some((i) => i.category === 'consultation'), `count=${suggested.length}`);
  check('suggest includes visit tests/meds', suggested.length >= 2,
    `items=${suggested.map((i) => i.description).join(', ')}`);
  r = await req('GET', '/api/billing/suggest?visit_id=999999');
  check('suggest unknown visit -> 404', r.status === 404, `got ${r.status}`);

  // --- FR-4.1 invoice creation ---

  r = await req('POST', '/api/billing/invoices', {
    patient_id: lucia.id,
    visit_id: visitWithKids.id,
    insurance_claim_ref: 'INS-77821',
    items: suggested.map((i) => ({ ...i, quantity: 1 })),
  });
  let inv = r.data?.invoice;
  check('create invoice from visit items', r.status === 201, `id=${inv?.id}`);
  check('invoice number generated', /^INV-\d{4}-\d{5}$/.test(inv?.invoice_number || ''),
    inv?.invoice_number);
  check('subtotal math', inv?.subtotal === inv?.total && Number(inv?.total) > 0,
    `total=${inv?.total}`);
  check('starts unpaid with zero paid',
    inv?.status === 'unpaid' && inv?.paid_amount === '0.00');
  check('insurance claim ref saved (FR-4.5)', inv?.insurance_claim_ref === 'INS-77821');
  check('items persisted', inv?.items?.length === suggested.length,
    `count=${inv?.items?.length}`);

  // validation
  r = await req('POST', '/api/billing/invoices', { patient_id: lucia.id, items: [] });
  check('empty items -> 400', r.status === 400, `got ${r.status}`);
  r = await req('POST', '/api/billing/invoices', {
    patient_id: 999999, items: [{ description: 'x', quantity: 1, unit_price: 1 }],
  });
  check('unknown patient -> 404', r.status === 404, `got ${r.status}`);
  r = await req('POST', '/api/billing/invoices', {
    patient_id: lucia.id, visit_id: visitWithKids.id,
    items: [{ description: 'x', quantity: 0, unit_price: 5 }],
  });
  check('quantity 0 -> 400', r.status === 400, `got ${r.status}`);
  r = await req('POST', '/api/billing/invoices', {
    patient_id: john.id, visit_id: visitWithKids.id,
    items: [{ description: 'x', quantity: 1, unit_price: 5 }],
  });
  check("visit of another patient -> 400", r.status === 400, `got ${r.status}`);

  // --- list ---
  r = await req('GET', `/api/billing/invoices?patient_id=${lucia.id}`);
  const list = r.data?.invoices ?? [];
  check('list by patient', r.status === 200 && list.length >= 1, `count=${list.length}`);
  check('list rows include balance', list.every((i) => i.balance !== undefined));
  r = await req('GET', '/api/billing/invoices?status=unpaid');
  check('status filter', r.data.invoices.every((i) => i.status === 'unpaid'));

  // --- FR-4.3 payments: partial then settle ---
  const total = Number(inv.total);
  const part = Math.round(total / 2 * 100) / 100;
  r = await req('POST', `/api/billing/invoices/${inv.id}/payments`, {
    amount: part, method: 'cash',
  });
  let paidInv = r.data?.invoice;
  check('partial payment -> partial status',
    r.status === 201 && paidInv?.status === 'partial' &&
    Number(paidInv?.paid_amount) === part,
    `got ${r.status} status=${paidInv?.status} paid=${paidInv?.paid_amount}`);
  check('balance recomputed',
    Number(paidInv?.balance) === Math.round((total - part) * 100) / 100,
    `balance=${paidInv?.balance}`);
  check('payment appears in list', paidInv?.payments?.length === 1);

  r = await req('POST', `/api/billing/invoices/${inv.id}/payments`, {
    amount: 999999, method: 'cash',
  });
  check('overpayment -> 400', r.status === 400, `got ${r.status}`);
  r = await req('POST', `/api/billing/invoices/${inv.id}/payments`, {
    amount: 5, method: 'bitcoin',
  });
  check('bad method -> 400', r.status === 400, `got ${r.status}`);

  const remainder = Math.round((total - part) * 100) / 100;
  r = await req('POST', `/api/billing/invoices/${inv.id}/payments`, {
    amount: remainder, method: 'insurance', reference: 'INS-77821',
  });
  paidInv = r.data?.invoice;
  check('final payment -> paid', r.status === 201 && paidInv?.status === 'paid',
    `status=${paidInv?.status}`);
  check('balance now zero', Number(paidInv?.balance) === 0);

  // --- FR-4.5 edit insurance ref + concurrency ---
  r = await req('PATCH', `/api/billing/invoices/${inv.id}`, {
    insurance_claim_ref: 'INS-99999', version: 99,
  });
  check('stale invoice edit -> 409', r.status === 409, `got ${r.status}`);
  r = await req('PATCH', `/api/billing/invoices/${inv.id}`, {
    insurance_claim_ref: 'INS-99999', version: paidInv.version,
  });
  check('invoice edit ok', r.status === 200 &&
    r.data.invoice.insurance_claim_ref === 'INS-99999');

  // --- void rules ---
  r = await req('POST', `/api/billing/invoices/${inv.id}/void`);
  check('cannot void paid invoice -> 400', r.status === 400, `got ${r.status}`);

  r = await req('POST', '/api/billing/invoices', {
    patient_id: john.id,
    items: [{ description: 'Consultation', category: 'consultation', quantity: 1, unit_price: 50 }],
  });
  const inv2 = r.data.invoice;
  r = await req('POST', `/api/billing/invoices/${inv2.id}/payments`, { amount: 50, method: 'card' });
  const paidInv2 = r.data.invoice;
  r = await req('POST', `/api/billing/invoices/${inv2.id}/void`);
  check('cannot void invoiced-with-payment -> 400', r.status === 400, `got ${r.status}`);

  // create a third, unpaid → void it → then payment rejected
  r = await req('POST', '/api/billing/invoices', {
    patient_id: john.id,
    items: [{ description: 'Consultation', category: 'consultation', quantity: 1, unit_price: 50 }],
  });
  const inv3 = r.data.invoice;
  r = await req('POST', `/api/billing/invoices/${inv3.id}/void`);
  check('admin voids unpaid invoice', r.status === 200 &&
    r.data.invoice.status === 'void', `got ${r.status}`);
  r = await req('POST', `/api/billing/invoices/${inv3.id}/payments`, { amount: 10, method: 'cash' });
  check('paying void invoice -> 400', r.status === 400, `got ${r.status}`);
  r = await req('PATCH', `/api/billing/invoices/${inv3.id}`, { notes: 'x', version: 1 });
  check('editing void invoice -> 400', r.status === 400, `got ${r.status}`);

  // --- FR-4.4 PDF ---
  const pdfRes = await fetch(`${BASE}/api/billing/invoices/${inv.id}/pdf`, {
    headers: { Cookie: cookie },
  });
  const buf = Buffer.from(await pdfRes.arrayBuffer());
  const isPdf = buf.subarray(0, 5).toString() === '%PDF-';
  check('invoice PDF downloads', pdfRes.status === 200 && isPdf &&
    pdfRes.headers.get('content-type') === 'application/pdf',
    `status=${pdfRes.status} bytes=${buf.length} type=${pdfRes.headers.get('content-type')}`);
  check('PDF has attachment filename',
    (pdfRes.headers.get('content-disposition') || '').includes('INV-'),
    pdfRes.headers.get('content-disposition'));

  // --- roles ---
  await login('rec@clinic.local', 'Password123!');
  r = await req('GET', '/api/billing/price-list');
  check('receptionist reads price list', r.status === 200, `got ${r.status}`);
  r = await req('POST', '/api/billing/price-list', { name: 'Hack', category: 'test', unit_price: 1 });
  check('receptionist cannot edit price list -> 403', r.status === 403, `got ${r.status}`);
  r = await req('POST', '/api/billing/invoices', {
    patient_id: lucia.id,
    items: [{ description: 'Consultation', category: 'consultation', quantity: 1, unit_price: 50 }],
  });
  const recInv = r.data?.invoice;
  check('receptionist creates invoice', r.status === 201, `id=${recInv?.id}`);
  r = await req('POST', `/api/billing/invoices/${recInv.id}/payments`, { amount: 50, method: 'cash' });
  check('receptionist records payment', r.status === 201, `got ${r.status}`);
  r = await req('POST', `/api/billing/invoices/${recInv.id}/void`);
  check('receptionist cannot void -> 403', r.status === 403, `got ${r.status}`);

  await login('jane@clinic.local', 'Password123!');
  r = await req('POST', '/api/billing/invoices', {
    patient_id: lucia.id,
    items: [{ description: 'x', category: 'other', quantity: 1, unit_price: 1 }],
  });
  check('doctor cannot create invoice -> 403', r.status === 403, `got ${r.status}`);
  r = await req('POST', `/api/billing/invoices/${recInv.id}/payments`, { amount: 1, method: 'cash' });
  check('doctor cannot record payment -> 403', r.status === 403, `got ${r.status}`);
  r = await req('GET', `/api/billing/invoices/${inv.id}`);
  check('doctor cannot read invoice', r.status === 403, `got ${r.status}`);
}

main().catch((e) => {
  console.error('SCRIPT ERROR', e);
  process.exit(1);
});
