import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repository root (one level above src/). */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const list = (v: string | undefined, fallback: string[]) =>
  v ? v.split(',').map(s => s.trim()).filter(Boolean) : fallback;

const pgliteDir = process.env.PGLITE_DIR || 'db/pglite-data';

export const config = {
  port: Number(process.env.PORT) || 4000,
  /** Postgres connection string. When empty, the embedded PGlite engine is used. */
  databaseUrl: process.env.DATABASE_URL || '',
  dbPoolSize: Number(process.env.DB_POOL_SIZE) || 10,
  /** PGlite data directory, or `memory://` for an in-memory database. */
  pgliteDir: pgliteDir.startsWith('memory://') ? pgliteDir : path.resolve(ROOT_DIR, pgliteDir),
  corsOrigins: list(process.env.CORS_ORIGINS, ['http://localhost:3000']),
  allowReset: (process.env.ALLOW_RESET ?? 'true').toLowerCase() === 'true',
};
