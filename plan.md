# Clinic Management System — Requirements Plan

A browser-based system for managing the day-to-day operations of a small-to-medium outpatient clinic.

---

## 1. Overview

### 1.1 Purpose
Replace paper-based and ad-hoc spreadsheet workflows with a single web application that handles patient records, appointments, billing, and reporting for a clinic.

### 1.2 Scope
- Single clinic deployment (multi-site is out of scope for v1).
- Accessible through a modern web browser on desktop and tablet.
- Serves three user roles: Administrator, Receptionist, and Doctor.

### 1.3 Assumptions
- Clinic operates on appointments plus limited walk-ins.
- Payments are recorded manually (cash/card/insurance); payment gateway integration is deferred to a later phase.
- English-only UI for v1; localization deferred.

---

## 2. User Roles & Permissions

| Role | Capabilities |
|---|---|
| **Administrator** | Full access: user management, clinic settings, reports, audit logs. |
| **Receptionist** | Patient registration, appointment scheduling, check-in/out, billing entry. |
| **Doctor** | View assigned appointments and patient records, record visit notes, prescribe, order tests, view own schedule. |

- Role-based access control (RBAC) enforced server-side on every request.
- Password-based login with account lockout after repeated failed attempts.
- Session timeout after inactivity (configurable, default 30 minutes).

---

## 3. Functional Requirements

### 3.1 Patient Management
- **FR-1.1** Register a new patient with: name, Father's name, gender, contact info, address, emergency contact, book number.
- **FR-1.2** Search patients by name, phone, or book number; view and edit demographics.
- **FR-1.3** Maintain a chronological record of visits per patient.
- **FR-1.4** Flag patients (e.g., allergies, VIP, outstanding balance) with visible alerts.
- **FR-1.5** Prevent duplicate records via name + Father's name + phone matching during registration.
- **FR-1.6** Soft-delete patients; full deletion restricted to Administrator.

### 3.2 Appointment Scheduling
- **FR-2.1** Create, reschedule, and cancel appointments with date, time slot, doctor, reason for visit.
- **FR-2.2** Day/week calendar view per doctor and per clinic-wide overview.
- **FR-2.3** Configure working hours and slot duration per doctor; block holidays.
- **FR-2.4** Detect and warn on scheduling conflicts (double-booking, out-of-hours slots).
- **FR-2.5** Walk-in registration that creates an ad-hoc appointment.
- **FR-2.6** Status workflow: `Scheduled → Checked In → In Consultation → Completed` / `Cancelled` / `No-Show`.
- **FR-2.7** Automatic reminders (email/SMS) 24 h before appointment (integration-dependent; stub allowed in v1).

### 3.3 Clinical Records (EMR-lite)
- **FR-3.1** Per-visit record: chief complaint, symptoms, diagnosis, vitals.
- **FR-3.2** Structured prescription entry: drug, dosage, frequency, duration; printable prescription slip.
- **FR-3.3** Lab/test orders with results entry and attachment upload (PDF/images).
- **FR-3.4** Patient timeline combining visits, prescriptions, and test results.
- **FR-3.5** Only the treating doctor (or Administrator) can edit a visit record; all others read-only.

### 3.4 Billing & Invoices
- **FR-4.1** Generate invoice from a completed visit: consultation fee, procedures, tests, medicines.
- **FR-4.2** Support itemized charges with configurable price list.
- **FR-4.3** Record payments (cash/card/insurance), support partial payments and outstanding balance.
- **FR-4.4** Print/download invoice as PDF.
- **FR-4.5** Insurance claim reference field per invoice.

### 3.5 Dashboard & Reporting
- **FR-5.1** Dashboard: today's appointments, patients checked in, revenue today, pending follow-ups.
- **FR-5.2** Reports: appointments by status, revenue by period, patient visits, doctor workload.
- **FR-5.3** Export reports as CSV/PDF.

### 3.6 Administration
- **FR-6.1** Manage user accounts (create, disable, reset password, assign role).
- **FR-6.2** Configure clinic settings: name, contact info, working hours, price list.
- **FR-6.3** Audit log of critical actions (login, record edits, deletions, payments).

---

## 4. Non-Functional Requirements

| ID | Requirement |
|---|---|
| **NFR-1** | Responsive UI: usable at 1024×768 and above; tablet-friendly. |
| **NFR-2** | Page load < 2 s for typical views on a LAN. |
| **NFR-3** | Availability: 99.5% during clinic hours. |
| **NFR-4** | Data backup: automated daily backup with documented restore procedure. |
| **NFR-5** | Security: HTTPS, hashed passwords (bcrypt/argon2), parameterized queries, CSRF/XSS protection. |
| **NFR-6** | Privacy: patient data access limited by role; sensitive data never logged. |
| **NFR-7** | Data integrity: all writes transactional; no partial records. |
| **NFR-8** | Browser support: latest 2 versions of Chrome, Edge, Firefox, Safari. |
| **NFR-9** | Audit trail retained for ≥ 1 year. |
| **NFR-10** | Accessibility: keyboard-navigable core flows, WCAG 2.1 AA contrast. |

---

## 5. Out of Scope (v1)

- Multi-clinic / multi-tenant support
- Online patient self-booking portal
- Payment gateway / card processing integration
- SMS/email provider integration (stub interfaces only)
- Accounting-grade financials and payroll
- Telemedicine / video consultations
- Mobile native apps

---

## 6. Technical Approach *(confirmed)*

- **Frontend:** React SPA (Vite), served statically and consuming a REST API.
- **Backend:** Node.js with Express, REST API.
- **Database:** PostgreSQL.
- **Auth:** Session or JWT-based, server-side RBAC.
- **Deployment:** Docker Compose on a single server; reverse proxy with TLS.

### Repository layout (monorepo)

```
clinic/
├── plan.md
├── client/          # React (Vite) frontend
├── server/          # Node/Express backend
│   ├── src/
│   │   ├── routes/
│   │   ├── middleware/   # auth, RBAC, validation, error handling
│   │   ├── db/           # schema, migrations, seed
│   │   └── app.js
│   └── package.json
├── docker-compose.yml   # local PostgreSQL
└── compose.prod.yml     # app, PostgreSQL, TLS proxy and backup service
```

---

## 7. Milestones (suggested)

1. ✅ **M1 — Foundation:** project setup, auth, RBAC, user management.
2. ✅ **M2 — Patients:** registration, search, profiles, flags.
3. ✅ **M3 — Appointments:** calendar, scheduling, status workflow.
4. ✅ **M4 — Clinical records:** visit notes, prescriptions, test orders.
5. ✅ **M5 — Billing:** invoices, payments, PDF output.
6. ✅ **M6 — Dashboard, reports, audit log UI.**

**Decisions made:** multi-user from day one (three roles, session auth,
optimistic concurrency with conflict detection, audit logging).

### Implementation status after security fixes

The M1–M6 checkmarks indicate implemented feature areas. The API integration
suite covers M2–M7 and passed 198 checks in an isolated PostgreSQL environment.
The client production build also passed.

| Area | Current state |
|---|---|
| Access and sessions | Doctors see assigned appointments and patients linked through appointments or visits. Doctors can read and edit their own visits. Clinical records and attachments are restricted to doctors and administrators. Sessions expire after 30 minutes of inactivity by default and have an eight hour maximum. |
| Patient management | Father’s name and book number are supported, and book numbers are searchable. Duplicate detection also uses name, date of birth and phone. Soft deletion is available. A full deletion endpoint is not implemented. |
| Scheduling | Administrators can configure hours, slot lengths and blocks in Settings. Booking uses the configured slot length and serializes competing requests. Authorized staff can explicitly override conflicts. Reminder records are scheduled 24 hours before the appointment. Email and SMS delivery remain a stub. |
| Clinical records | The patient timeline combines visits and appointments in the client. Expand a visit to see prescriptions and test results. Prescription slips open as PDFs. The plan’s read-only access for all other roles needs clinic review because receptionists cannot read clinical records. |
| Billing and reports | Payments lock the invoice while checking the balance. Reports export CSV and PDF. Invoices can still be created without a completed visit, and pending follow-ups currently count future scheduled appointments. |
| Security and audit | Login throttling, session revocation, upload checks, security headers and origin checks are in place. Database triggers record changes in the same transaction. Application audit events record the actor and omit free text. Clinical reads are logged. |
| Deployment and recovery | The production Compose file includes the app, private database, Caddy TLS proxy and daily database and upload backups. Recovery guidance is in deploy/README.md. Off-host backup copies and restore drills remain operational tasks. |

Performance, availability, browser compatibility, accessibility and the one-year
audit retention requirement still need operational verification. Existing demo
accounts require password rotation. See Security_review.md for security limits
and deployment actions.

---

## 8. Open Questions

1. What is the expected peak concurrency (simultaneous users)?
2. Which EMR fields are legally required in the clinic's jurisdiction?
3. Is SMS/e-mail reminder integration needed for launch, or is a stub sufficient?
4. Any existing patient data to migrate? If so, from what source/format?
5. Who owns hosting and backups — clinic IT or external?
