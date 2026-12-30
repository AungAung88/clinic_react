/**
 * Runs every milestone suite against a throwaway database.
 *
 *   npm test
 *
 * Drops and recreates `clinic_test`, applies migrations and seeds it, boots a
 * second API instance on its own port, then runs m2-m6 in order. Your dev
 * database is never touched. Set TEST_DATABASE_NAME / TEST_PORT to override.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDir = path.join(serverDir, 'test');

const SUITES = [
  'm2-patients.mjs',
  'm3-appointments.mjs',
  'm4-visits.mjs',
  'm5-billing.mjs',
  'm6-dashboard.mjs',
  'm7-security.mjs',
];

const DB_NAME = process.env.TEST_DATABASE_NAME || 'clinic_test';
const PORT = Number(process.env.TEST_PORT || 3011);
const BASE_URL = `http://localhost:${PORT}`;

if (!/^[a-z_][a-z0-9_]*_test$/.test(DB_NAME)) {
  console.error(`Refusing unsafe database name: ${DB_NAME}`);
  process.exit(1);
}

// Same server as dev, different database name.
const devUrl =
  process.env.DATABASE_URL ||
  'postgres://clinic:clinic_dev_password@localhost:5432/clinic';
if (new URL(devUrl).pathname === `/${DB_NAME}`) {
  throw new Error('Test database must differ from the development database');
}
const adminUrl = new URL(devUrl);
adminUrl.pathname = '/postgres';
const testUrl = new URL(devUrl);
testUrl.pathname = `/${DB_NAME}`;

const log = (msg) => console.log(`\n=== ${msg}`);

function run(command, args, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: serverDir,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
  });
}

const node = process.execPath;

async function resetDatabase() {
  const pool = new pg.Pool({ connectionString: adminUrl.toString() });
  try {
    await pool.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await pool.query(`CREATE DATABASE ${DB_NAME}`);
  } finally {
    await pool.end();
  }
}

async function waitForServer(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/me`);
      if (res.status) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function main() {
  log(`resetting database ${DB_NAME}`);
  await resetDatabase();

  log('applying migrations');
  let res = await run(node, ['src/db/migrate.js'], {
    DATABASE_URL: testUrl.toString(),
  });
  process.stdout.write(res.out);
  if (res.code !== 0) throw new Error(`migrate exited ${res.code}`);

  log('seeding');
  res = await run(node, ['src/db/seed.js'], { DATABASE_URL: testUrl.toString(), DEMO_SEED: 'true', ADMIN_EMAIL: 'admin@clinic.local', ADMIN_PASSWORD: 'Admin123!' });
  process.stdout.write(res.out);
  if (res.code !== 0) throw new Error(`seed exited ${res.code}`);

  log(`starting API on ${BASE_URL}`);
  const server = spawn(node, ['src/server.js'], {
    cwd: serverDir,
    env: {
      ...process.env,
      DATABASE_URL: testUrl.toString(),
      PORT: String(PORT),
      NODE_ENV: 'test',
      CLIENT_DIST: path.join(serverDir, '..', 'client', 'dist'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));

  const stopServer = () => {
    if (!server.killed) server.kill();
  };
  process.on('exit', stopServer);

  try {
    if (!(await waitForServer())) {
      console.error(serverLog);
      throw new Error('API did not become ready');
    }

    const results = [];
    for (const suite of SUITES) {
      log(`running ${suite}`);
      const r = await run(node, [path.join('test', suite)], { BASE_URL });
      process.stdout.write(r.out);
      const pass = (r.out.match(/^PASS/gm) || []).length;
      const fail = (r.out.match(/^FAIL/gm) || []).length;
      const crashed = r.code !== 0 || /SCRIPT ERROR/.test(r.out);
      results.push({ suite, pass, fail, crashed, code: r.code });
    }

    log('summary');
    let totalPass = 0;
    let totalFail = 0;
    let broken = false;
    for (const r of results) {
      totalPass += r.pass;
      totalFail += r.fail;
      const status = r.crashed ? 'CRASH' : r.fail > 0 ? 'FAIL' : 'ok';
      if (status !== 'ok') broken = true;
      console.log(
        `  ${status.padEnd(5)} ${r.suite.padEnd(24)} pass=${r.pass} fail=${r.fail}`
      );
    }
    console.log(`\n  total: ${totalPass} passed, ${totalFail} failed`);

    if (broken || totalFail > 0) process.exitCode = 1;
  } finally {
    stopServer();
  }
}

main().catch((err) => {
  console.error('\nRUNNER ERROR:', err.message);
  process.exit(1);
});
