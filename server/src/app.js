import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { config } from './config.js';
import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import patientsRoutes from './routes/patients.js';
import appointmentsRoutes from './routes/appointments.js';
import schedulesRoutes from './routes/schedules.js';
import visitsRoutes from './routes/visits.js';
import billingRoutes from './routes/billing.js';
import reportsRoutes from './routes/reports.js';
import adminRoutes from './routes/admin.js';
import { notFoundHandler, errorHandler } from './middleware/errors.js';

export function createApp() {
  const app = express();
  // Enable only when the app is reachable exclusively through the configured proxy.
  if (process.env.TRUST_PROXY_HOPS) {
    const hops = Number(process.env.TRUST_PROXY_HOPS);
    if (!Number.isInteger(hops) || hops < 1 || hops > 5) throw new Error('Invalid TRUST_PROXY_HOPS');
    app.set('trust proxy', hops);
  }
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      let allowed = !origin;
      if (origin) {
        try {
          const parsed = new URL(origin);
          allowed = parsed.host === req.get('host') ||
            (process.env.NODE_ENV !== 'production' && origin === 'http://localhost:5173');
        } catch { allowed = false; }
      }
      if (!allowed || req.get('sec-fetch-site') === 'cross-site') {
        return res.status(403).json({ error: 'Cross-site request rejected' });
      }
    }
    next();
  });
  app.use(express.json());
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/patients', patientsRoutes);
  app.use('/api/appointments', appointmentsRoutes);
  app.use('/api/schedules', schedulesRoutes);
  app.use('/api/visits', visitsRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api', adminRoutes);
  app.use('/api', notFoundHandler);

  // Serve the built SPA when available (production); in dev the Vite
  // dev server runs separately and proxies /api here.
  const dist = path.resolve(config.clientDist);
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        return res.sendFile(path.join(dist, 'index.html'));
      }
      next();
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
