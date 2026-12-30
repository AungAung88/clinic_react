# Codebase review against plan.md

## Current assessment

M1–M6 feature areas are implemented. Security and integrity fixes have been
applied since the initial review. The API suite passed 198 checks across M2–M7
against an isolated PostgreSQL container. The client production build passed.
This review also records gaps that still need a clinic or deployment decision.

## Findings after fixes

| Area | Current state |
|---|---|
| FR-1.1/1.2/1.5 | Father’s name and book number are stored and editable. Book number is searchable and unique when supplied. Duplicate detection checks name and date of birth, name and phone, phone and date of birth, and name, father’s name and phone. These new fields remain optional for existing records. |
| FR-1.6 | Administrators can soft-delete patients. There is no full deletion endpoint. Decide retention and deletion rules before implementing one. |
| FR-2.3/2.4 | Settings includes doctor hours, slot lengths and full-day blocks. The server uses the configured slot length and serializes bookings for each doctor and day. Authorized users can override conflicts explicitly. |
| FR-2.7 | A reminder record is maintained for 24 hours before an appointment. Delivery to email or SMS is still a stub, as allowed in v1. |
| FR-3.2/3.4 | Prescription slips open as PDFs. The client combines visits and appointments in the patient timeline and loads prescriptions and test results when a visit is expanded. |
| FR-3.5 / NFR-6 | Doctors can read and edit their own visits. Administrators have access to all visits. Receptionists cannot read clinical notes or attachments. The plan says all other roles are read-only, so the clinic should confirm this narrower access policy. |
| FR-4.1/5.1 | Invoices can still be created without a completed visit. Pending follow-ups count future scheduled appointments. Confirm the intended definition of follow-up and whether to require a completed visit. |
| FR-6.3 / NFR-7 | Database triggers record changes in the mutation transaction. Application audit events identify the actor and omit free text. Settings changes are audited. Some application audit events are written after the mutation, so the actor record and mutation are not always atomic. |
| NFR-4 / deployment | Production Compose includes the app, TLS proxy, private database, persistent uploads and daily backups. Recovery instructions are in deploy/README.md. Off-host copies, monitoring and restore drills remain operational tasks. |

## Security and integrity changes

- Doctors see assigned appointments and patients linked through appointments or
  visits. They cannot create visits under another doctor’s identity.
- Billing is restricted to administrators and receptionists. Dashboard data is
  scoped for doctors.
- Sessions have a configurable idle timeout, an eight hour maximum and
  revocation on logout, password reset, role change or account status change.
- Payments lock the invoice before checking its balance. Booking uses a
  transaction and a lock for each doctor and date.
- Uploads are authorized before storage, checked against basic file signatures
  and stored under random names. Signature checks do not scan for malware.
- Login throttling, atomic failed attempt counters, origin checks, security
  headers and CSV formula protection are in place.
- Demo seeding is opt-in. Production seeding requires an admin password of at
  least 12 characters. Existing demo accounts still need rotation.

## Remaining verification and decisions

- Confirm clinical access, completed visit billing and follow-up definitions
  with the clinic.
- Verify tablet layouts, keyboard navigation, contrast and browser support.
  Accessibility and performance targets have not been measured here.
- Establish monitoring for availability and backups, test restoration, and
  confirm audit retention for at least one year.
- Add focused coverage for idle expiry, lockout, upload rejection and access
  boundaries as needed. M7 covers session revocation, access restrictions,
  concurrent booking and payment, and book number search.
- The integration suite uses a disposable database and resets its target.
  Use a dedicated test database when running it.

See Security_review.md for the security findings and deployment considerations.
