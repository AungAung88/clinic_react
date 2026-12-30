# Codebase Review vs `plan.md`

**Verdict:** The M1–M6 checkmarks in `plan.md:140-145` are broadly honest for feature existence, but not for plan conformance or production readiness. The CRUD surface for patients, appointments, visits, billing, reports, users, and settings exists end-to-end (React/Vite + Express + Postgres, matching `plan.md:112-134`), with genuinely good pieces: server-side RBAC reload per request (`server/src/middleware/auth.js:20-28`), lockout (`server/src/routes/auth.js:52-68`), optimistic concurrency on main entities, invoice/report PDF+CSV, ~183 API checks across `server/test/m2–m6` (strongest: billing). Clean git hygiene: no tracked `node_modules/`, `dist/`, `uploads/`, or real `.env`.

## Missing/partial vs plan

| Area | Gap |
|---|---|
| FR-1.1/1.5 | **Father's name and book number don't exist** — substituted with `national_id`/`insurance_number` (`server/src/db/migrations/002_patients.sql:14-15`); duplicate key is name+phone/DOB instead. No hard-delete either (FR-1.6). |
| FR-2.3 | Doctor schedules exist server-side (`server/src/routes/schedules.js`) but **no client UI to configure hours/slots/holidays**, and configured `slot_minutes` is ignored — the client supplies duration (`appointments.js:180`). |
| FR-2.7 | Reminders are an audit-row stub only, and `remind_at` equals the appointment time, not −24h (`appointments.js:216-223`). |
| FR-3.2/3.4 | Structured prescriptions exist, but **no printable prescription slip** (no print CSS anywhere); no combined timeline endpoint — client merges visits+appointments, nested Rx/tests excluded. |
| FR-4.1/5.1 | Invoices can be raised from non-completed visits (`billing.js:292-302`); "pending follow-ups" is just future scheduled appointments (`reports.js:67-72`). |

## Highest risks (fix before real patient data)

1. **Read-side RBAC is effectively open**: any authenticated role can read all clinical notes, invoices/PDFs, clinic-wide appointments, and dashboard revenue (`visits.js`, `billing.js`, `reports.js:48`) — contradicts the role table and NFR-6. UI matches this (all main routes open to all roles, `client/src/App.tsx:51-64`).
2. **Race conditions**: double-booking and payments are check-then-act without transactions/DB constraints (`appointments.js:55-118`, `billing.js:473-510`) — concurrent requests can double-book or lose payments.
3. **Integrity/auth holes**: doctors can create visits under another doctor's ID (`visits.js:152-165`); lab attachments upload before ownership checks with client-trusted MIME types (`visits.js:408-418`); password reset doesn't revoke live JWTs.
4. **Session timeout missing**: fixed 8h JWT vs the planned configurable 30-min idle timeout (`plan.md:34`); no rate limiting, helmet, or CSRF token beyond SameSite.
5. **Not deployable as planned (§6/NFR-4)**: `docker-compose.yml` runs Postgres only — no app service, Dockerfile, or TLS proxy; Postgres port published with a hardcoded password (`docker-compose.yml:8-10`); uploads are cwd-relative with no volume; **no backup/restore procedure at all**; seed ships known passwords and logs the admin password (`server/src/db/seed.js:5,20`).
6. **Smaller bugs**: patient search breaks on mixed case (`patients.js:109-113`), terminal appointments can be rescheduled, audit writes are fire-and-forget outside transactions and log patient names (`util/audit.js`, `patients.js:203`), settings PUT has no audit/version.

## Client & tests

Client is coherent and strict-TS clean, but: zero `aria-*`/focus handling in modals, tables overflow on tablet widths (NFR-1/10 risk), no 401 redirect on session expiry, and large duplicated files (`VisitSection.tsx` 862 lines, `styles.css` 1,487). Tests cover M2–M6 well but have **no M1/auth suite** (lockout, logout, 401s untested), no client tests, and shared-DB order dependence.

**Suggested priority:** read-scoping/RBAC → transactional booking/payments → visit-doctor + attachment fixes → idle session timeout → Father's name/book number + prescription slip → Docker app/TLS/backup runbook. No code was changed and test suites were inspected, not run.
