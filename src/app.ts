import cors from 'cors';
import express from 'express';
import { config } from './config.ts';
import { errorHandler } from './errors.ts';
import { router } from './routes.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: config.corsOrigins, allowedHeaders: ['Content-Type', 'X-Actor-Id'] }));
  // Bulk uploads can carry a few thousand rows.
  app.use(express.json({ limit: '5mb' }));
  app.use(router);
  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use(errorHandler);
  return app;
}
