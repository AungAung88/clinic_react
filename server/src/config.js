import 'dotenv/config';

const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  console.error('FATAL: JWT_SECRET is not set. Copy .env.example to .env and set it.');
  process.exit(1);
}

export const config = {
  port: Number(process.env.PORT || 3001),
  jwtSecret,
  jwtExpiresIn: '8h',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgres://clinic:clinic_dev_password@localhost:5432/clinic',
  clientDist: process.env.CLIENT_DIST || '../client/dist',
};
