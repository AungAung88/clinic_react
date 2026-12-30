import 'dotenv/config';

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  console.error('FATAL: JWT_SECRET is not set. Copy .env.example to .env and set it.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  if (jwtSecret.length < 32 || process.env.COOKIE_SECURE !== 'true' || !process.env.DATABASE_URL) {
    throw new Error('Production requires a 32+ character JWT_SECRET, COOKIE_SECURE=true and DATABASE_URL');
  }
}

export const config = {
  port: Number(process.env.PORT || 3001),
  jwtSecret,
  jwtExpiresIn: '8h',
  idleMinutes: (() => {
    const n = Number(process.env.SESSION_IDLE_MINUTES || 30);
    if (!Number.isInteger(n) || n < 1 || n > 480) throw new Error('Invalid SESSION_IDLE_MINUTES');
    return n;
  })(),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://clinic:clinic_dev_password@localhost:5432/clinic',
  clientDist: process.env.CLIENT_DIST || '../client/dist',
};
