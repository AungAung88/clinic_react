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
copy .env.example .env      # then set a real JWT_SECRET
npm run migrate             # apply DB migrations
npm run seed                # create the initial admin user
npm run dev                 # http://localhost:3001

# 3. Frontend — terminal 2
cd client
npm install
npm run dev                 # http://localhost:5173
```

Open **http://localhost:5173** and sign in:

| Field | Value |
|---|---|
| Email | `admin@clinic.local` |
| Password | `Admin123!` |

> The admin credentials come from `server/.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`)
> and are only used the first time `npm run seed` runs. Change them before
> seeding a shared environment.

## Scripts

| Where | Command | Purpose |
|---|---|---|
| `server/` | `npm run dev` | Start API with auto-reload |
| `server/` | `npm run migrate` | Apply pending DB migrations |
| `server/` | `npm run seed` | Create initial admin user |
| `client/` | `npm run dev` | Start Vite dev server (proxies `/api`) |
| `client/` | `npm run build` | Type-check + production build |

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
