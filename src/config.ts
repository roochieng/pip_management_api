import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root (one level above src/). */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const list = (v: string | undefined, fallback: string[]) =>
  v ? v.split(',').map(s => s.trim()).filter(Boolean) : fallback;

export const config = {
  port: Number(process.env.PORT) || 4000,
  dbPath: path.resolve(ROOT_DIR, process.env.DB_PATH || 'db/pip_manager.db'),
  corsOrigins: list(process.env.CORS_ORIGINS, ['http://localhost:3000']),
  allowReset: (process.env.ALLOW_RESET ?? 'true').toLowerCase() === 'true',
};
