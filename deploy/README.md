# Deployment and recovery

## HTTPS deployment

1. Point the clinic domain's DNS at the server. Allow inbound TCP 80 and 443.
2. Copy `.env.prod.example` to `.env.prod`. Set `CLINIC_DOMAIN` to the public
   hostname. Generate independent random values for `POSTGRES_PASSWORD` and
   `JWT_SECRET`. Use a hexadecimal database password so it is safe in the URL.
   Set a unique `ADMIN_PASSWORD` of at least 12 characters and restrict access
   to the environment file.
3. Start the stack with the commands below.

```sh
docker compose --env-file .env.prod -f compose.prod.yml up -d --build
docker compose --env-file .env.prod -f compose.prod.yml run --rm app npm run seed
```

The app applies migrations at startup. Seeding creates the initial administrator
and price list. Demo data is disabled by default. Remove `ADMIN_PASSWORD` from the
environment file after initial setup and recreate the app container. Caddy
obtains and renews TLS certificates. PostgreSQL is private to the Compose
network.

Back up existing data before upgrading. Migrations invalidate existing JWTs
because they lack a session ID. Users must sign in again. Rotate any accounts
created with demo credentials. Seeding does not rotate existing passwords.
Review clinical access with the clinic before launch. Doctors see patients linked
through appointments or visits and can read their own visits. Receptionists can
access demographics and billing, but clinical notes and attachments are
restricted to doctors and administrators.

`SESSION_IDLE_MINUTES` defaults to 30. Sessions have an eight-hour absolute
maximum. Login throttling is per process. Configure a shared proxy limit if
running multiple application instances.

## Backups and restore

The backup service makes a PostgreSQL custom-format dump and an uploads archive
daily, retaining local files for approximately 30 days. Monitor service logs
and disk space. Copy backups to encrypted, access-controlled off-host storage.
The local volume alone does not protect against host loss. The database dump and
uploads archive are taken sequentially, so stop writes during a coordinated
backup when an exact snapshot is required.

Inspect the backup service and list a dump with the following commands,
substituting the actual timestamp.

```sh
docker compose --env-file .env.prod -f compose.prod.yml logs backup
docker compose --env-file .env.prod -f compose.prod.yml exec backup ls -l /backups
docker compose --env-file .env.prod -f compose.prod.yml exec backup pg_restore --list /backups/clinic-TIMESTAMP.dump
```

Test restoration on an isolated stack with separate volumes. Copy the matching
dump and uploads archive to that stack. Create a new empty database and use
`pg_restore --exit-on-error --no-owner -d NEW_DATABASE DUMP_FILE` with the
isolated database connection. Extract the archive into its empty uploads volume
and verify patient records, attachments, login and reports. For a production
recovery, stop application writes, preserve the current volumes, restore the
verified database and matching uploads, then start the app against the restored
data. Exercise this procedure regularly and record the results.

## Local development

The default Compose file starts a loopback-only development database. Enable
`DEMO_SEED=true` in `server/.env` only for a disposable demo database. Never
use demo accounts with real patient data.
