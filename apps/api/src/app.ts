// Builds the Express app without listening, so tests can drive it with supertest.
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config';
import { errorHandler, notFoundRoute } from './errors';
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { documentsRouter } from './routes/documents';
import { conversationsRouter } from './routes/conversations';
import { accountRouter } from './routes/account';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Behind the Next.js proxy (and, when deployed, the host's load balancer): trust exactly those
  // hops so rate limits see the real client IP and a client cannot fake it.
  app.set('trust proxy', config.TRUST_PROXY_HOPS);

  app.use(helmet());
  // The browser talks to Next.js (same origin), but lock CORS anyway in case the API is hit directly.
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(healthRouter);
  api.use(authRouter);
  api.use(documentsRouter);
  api.use(conversationsRouter);
  api.use(accountRouter);
  app.use('/api', api);

  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}
