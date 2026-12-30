# Clinic Management System

Browser-based system for running a small outpatient clinic: users & roles today;
patients, appointments, clinical records, and billing in later milestones.

**Requirements:** see [plan.md](plan.md)

## Stack

- **Frontend:** React 19 + TypeScript + Vite (`client/`)
- **Backend:** Node.js + Express REST API (`server/`)
- **Database:** PostgreSQL 16 in Docker (`docker-compose.yml`)
- **Auth:** JWT session cookie (httpOnly) + server-side RBAC

## Quick start (development)

Prerequisites: Node 20+ and Docker Desktop.

```powershell
# 1. Start PostgreSQL
docker compose up -d

# 2. Backend — terminal 1
cd server
npm install
Copy-Item .env.example .env # then set JWT_SECRET and ADMIN_PASSWORD
# For the disposable demo only, set DEMO_SEED=true and ADMIN_PASSWORD=Admin123!
npm run migrate             # apply DB migrations
npm run seed                # admin + demo staff, patients, schedules, price list
npm run dev                 # http://localhost:3001

# 3. Frontend — terminal 2
cd client
npm install
npm run dev                 # http://localhost:5173
```

Open **http://localhost:5173** and sign in:

| Role | Email | Password |
|---|---|---|
| Administrator | `admin@clinic.local` | `Admin123!` |
| Doctor | `jane@clinic.local` | `Password123!` |
| Doctor | `doc2@clinic.local` | `Password123!` |
| Receptionist | `rec@clinic.local` | `Password123!` |

The seed also creates three demo patients (Maria Garcia, John Smith, Lucia
Nguyen), Mon–Fri schedules for both doctors, a 12-item price list, and a few
appointments on the next weekday, so the app has data on first run. It is
idempotent — re-running it never duplicates anything.

> The credentials above apply only when explicitly enabling `DEMO_SEED=true`.
> Without it, seeding requires a 12-character or longer admin password and
> creates no demo staff or patients. Existing accounts are never reset by seeding.

See [deployment and recovery](deploy/README.md) for HTTPS deployment, backups,
session settings, and migration guidance.

## Scripts

| Where | Command | Purpose |
|---|---|---|
| `server/` | `npm run dev` | Start API with auto-reload |
| `server/` | `npm run migrate` | Apply pending DB migrations |
| `server/` | `npm run seed` | Idempotent seed: admin, demo staff/patients, schedules, price list |
| `server/` | `npm test` | Full API suite against a throwaway `clinic_test` database |
| `client/` | `npm run dev` | Start Vite dev server (proxies `/api`) |
| `client/` | `npm run build` | Type-check + production build |

## Tests

`npm test` (from `server/`) runs every milestone suite end to end:

1. Drops and recreates a **separate** `clinic_test` database — your dev data
   is never touched.
2. Applies all migrations and runs the seed, so each run starts from the same
   known state.
3. Boots a second API instance on port `3011`.
4. Runs `test/m2-patients.mjs` … `test/m6-dashboard.mjs` in order and prints a
   pass/fail summary; a failing or crashing suite exits non-zero.

Override with `TEST_DATABASE_NAME` / `TEST_PORT` if you need to. Suites talk to
the API over HTTP only, so they exercise the same routes, RBAC and validation
the UI uses.

## Project layout

```
clinic/
├── plan.md              # requirements & milestones
├── docker-compose.yml   # PostgreSQL 16
├── client/              # React SPA
│   └── src/
│       ├── pages/       # Login, Dashboard, Appointments, Billing, Patients, Users, Reports, Audit, Settings
│       ├── components/  # Layout, patient/appointment/invoice forms, visit timeline
│       ├── auth.tsx     # session context
│       └── api.ts       # fetch wrapper (cookie auth, errors)
└── server/              # Express API
    ├── test/            # m2-m6 API suites + runner (npm test)
    └── src/
        ├── routes/      # auth, users, patients, appointments, schedules, visits, billing, reports, admin
        ├── middleware/  # requireAuth, requireRole, errors
        ├── db/          # pool, migrations, seed
        └── util/        # audit log
```

## Conventions

- **Optimistic concurrency:** update payloads include the record's `version`;
  a stale version returns `409` and the UI reloads the latest data.
- **Audit trail:** logins, failed logins, record creation/edits, deletions,
  and payments are written to `audit_log` (viewable at `/audit`, admin only).
- **Errors:** API responses are JSON `{ "error": "message" }` with an
  appropriate HTTP status.

## Milestones

1. ✅ **M1 — Foundation:** scaffold, auth, RBAC, user management
2. ✅ **M2 — Patients:** registration, search, profiles, flags
3. ✅ **M3 — Appointments:** calendar, scheduling, status workflow
4. ✅ **M4 — Clinical records:** visit notes, prescriptions, test orders
5. ✅ **M5 — Billing:** invoices, payments, PDF output
6. ✅ **M6 — Dashboard, reports, audit log UI**
