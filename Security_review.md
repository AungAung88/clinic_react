# Security review — Clinic project

## Status

The security fixes below are implemented. The API integration suite passed
198 checks across M2–M7 against an isolated PostgreSQL container. The client
production build, server syntax checks, HTTP security smoke checks and production
Compose configuration validation also passed.

This is a code review and targeted verification. It does not establish that a
production deployment is secure or that all vulnerabilities have been found.

## Findings and fixes

| Original severity | Finding | Current state |
|---|---|---|
| High | Default credentials in seed data | Demo accounts require explicit DEMO_SEED=true. Normal seeding requires an admin password of at least 12 characters and does not log it. Existing demo accounts still require rotation. |
| High | JWTs remained usable after logout or password reset | Tokens now reference database sessions. Logout removes the session. Password, role and account status changes revoke sessions. The idle timeout defaults to 30 minutes, with an eight hour maximum. |
| High | Clinical and billing reads were open to all roles | Doctors see their assigned appointments and linked patients and can read their own visits. Clinical records and attachments are restricted to doctors and administrators. Billing is restricted to administrators and receptionists. Doctor dashboard data is scoped. The clinic should confirm the clinical read policy. |
| High | Doctors could create visits under another doctor's identity | Visit creation checks the doctor identity and validates any linked appointment. |
| High | Concurrent payments could overwrite balances | Payment processing locks the invoice row and checks its current status and balance inside the transaction. Booking also uses a transaction and a lock per doctor and date. Staff can explicitly override scheduling conflicts. |
| Medium | Uploads trusted MIME types and were stored before authorization | The route checks access and the test order before storage, checks basic file signatures, uses random names and cleans up failed writes. Signature checks do not detect malware. |
| Medium | Login throttling and lockout were weak | Login requests are limited per IP in each process. Failed attempt counters are updated atomically. Multiple app instances need a shared limit at the proxy. |
| Medium | PostgreSQL was exposed with a development password | Local Compose binds PostgreSQL to loopback. Production Compose keeps it on the private network and requires a password. |
| Medium | Audit writes could fail silently and clinical reads were unlogged | Database triggers record mutations in the same transaction. Application events record the actor and omit free text. Clinical reads and attachment downloads are logged. Some actor events are written after the mutation. |
| Medium | CSV exports could contain spreadsheet formulas | Export cells that begin with formula characters are escaped. |
| Medium | Cookie, header and cross-site request protection was incomplete | Production configuration requires secure cookies and a database URL. Responses include security headers and unsafe requests with a disallowed Origin or cross-site fetch metadata are rejected. Requests without an Origin are accepted for API clients. |

## Remaining deployment actions

- Rotate credentials for any existing accounts created with demo passwords.
  Seeding does not reset existing accounts.
- Use a strong, unique JWT secret and database password. Follow
  [deployment and recovery guidance](deploy/README.md) for TLS and backups.
- Confirm the clinical access policy with the clinic. Review historical audit
  entries for sensitive information and establish the required retention policy.
- Monitor backups, copy them to encrypted off-host storage and perform restore
  drills. The local backup volume alone does not protect against host loss.
- Consider malware scanning for attachments and a dedicated database role
  with limited privileges. Review proxy configuration and rate limits in the
  actual deployment.

## Verification and limits

- The integration suite covered role restrictions, session revocation,
  concurrent booking and payment, patient book number search and existing
  workflows. It ran against a disposable database.
- HTTP smoke checks covered health, authentication rejection, security headers
  and rejection of a cross-site request.
- Dependency vulnerability status remains unverified. The earlier npm audit
  attempt could not resolve the npm registry.
- The production stack and restore procedure have not been exercised end to
  end. Accessibility, performance, availability and audit retention targets
  require separate verification.
