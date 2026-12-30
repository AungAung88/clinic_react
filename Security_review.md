# Security audit — Clinic project

**Overall risk: High.** Security hardening is needed before handling real patient data.

## Findings

| Severity | Finding | Location |
|---|---|---|
| High | Default administrator and staff credentials allow account takeover if seed data reaches a deployed environment. | `server/src/db/seed.js:5–26` |
| High | Password resets and logout do not invalidate existing JWTs. A stolen token remains usable for up to 8 hours while the account is active. | `server/src/middleware/auth.js:15`, `server/src/routes/auth.js:27,87`, `server/src/routes/users.js:130` |
| High | All authenticated roles can read clinical records and test attachments. Receptionists can access sensitive medical information, and doctors can read other doctors’ records. Confirm whether this matches the intended access policy. | `server/src/routes/visits.js:100–138,460` |
| High | Doctors can create visits under another doctor’s identity by supplying an arbitrary `doctor_id`. | `server/src/routes/visits.js:152–165` |
| High | Payment processing has a race condition. Concurrent requests can record multiple payments while overwriting the invoice’s paid balance. A concurrent void can also conflict with payment recording. | `server/src/routes/billing.js:476–512,539–552` |
| Medium | File uploads trust the client-supplied MIME type. Files are written before ownership and test existence checks, potentially leaving unauthorized or abandoned files on disk. | `server/src/routes/visits.js:36–51,408–431` |
| Medium | Login protection lacks request throttling and uses a non-atomic failed-attempt counter, allowing concurrent attempts to bypass account lockout limits. | `server/src/routes/auth.js:38–68` |
| Medium | PostgreSQL uses a published development password and exposes its port on all host interfaces by default. | `docker-compose.yml:7–11` |
| Medium | Audit logging is best-effort and failures do not prevent sensitive changes. Clinical record reads are not logged. | `server/src/util/audit.js:3–10`, `server/src/routes/visits.js:100–138` |
| Medium | CSV exports do not neutralize spreadsheet formulas. A malicious doctor name could become a formula when an administrator opens a report. | `server/src/routes/reports.js:292–296` |
| Medium | Secure cookies are disabled by default, and the application lacks explicit security headers and CSRF protection. SameSite=Lax provides some CSRF mitigation. | `server/src/config.js:14`, `server/src/app.js:17–24` |

## Recommended fixes, in priority order

1. Remove default credentials from deployed environments and rotate any accounts created with them.
2. Implement revocable sessions and invalidate them on password reset, logout, and account security changes.
3. Enforce clinical access permissions on every read and write. Restrict doctors to their own identity when creating visits.
4. Lock invoice rows inside payment transactions and validate balances and status after acquiring the lock.
5. Validate uploaded file contents, authorize before storage, generate random filenames, and clean up failed uploads.
6. Add login throttling, atomic lockout counters, HTTPS-only cookies, CSRF defenses, and security headers.
7. Make sensitive audit events durable and record access to patient clinical data.
8. Sanitize CSV cells and restrict database network exposure.

## Existing controls

- SQL queries generally use parameterized values.
- Passwords are hashed with bcrypt.
- Authentication cookies are HttpOnly and use SameSite=Lax.
- Role checks are enforced server-side for many write operations.
- Disabled accounts and role changes are checked against the database on each authenticated request.
- Upload size is capped at 10 MB.

## Audit limitations

This was primarily a source-code review. `npm audit` could not resolve the npm registry, so dependency vulnerabilities remain unverified. The integration suite was not run because it drops and recreates a database. Findings are based on code inspection and have not been verified through live exploitation.
