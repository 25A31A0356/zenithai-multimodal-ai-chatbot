import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { env, isProd } from './config/env';
import { loadUser } from './middleware/auth';
import { csrfProtection } from './middleware/csrf';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiLimiter } from './middleware/rateLimit';
import { router } from './routes';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (isProd) app.set('trust proxy', 1); // Render/Railway terminate TLS in front of us

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  const origins = env.FRONTEND_URL.split(',').map((o) => o.trim().replace(/\/$/, ''));
  app.use(cors({ origin: origins, credentials: true }));
  app.use('/api/ai/temporary-chat', express.json({ limit: '6mb' }));
  app.use(express.json({ limit: '256kb' }));
  app.use(cookieParser());

  app.use('/api', apiLimiter, loadUser, csrfProtection, router);

  // Optional: serve the built frontend from the same server (single-host deploys).
  const web = path.resolve(__dirname, '../../frontend/dist');
  if (isProd && fs.existsSync(path.join(web, 'index.html'))) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }

  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  return app;
}
