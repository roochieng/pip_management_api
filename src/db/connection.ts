/**
 * PostgreSQL access.
 *
 * - DATABASE_URL set   -> a real Postgres server through `pg` (production, staging,
 *                         or a local Postgres install).
 * - DATABASE_URL unset -> PGlite: the same Postgres engine embedded in Node, stored
 *                         in PGLITE_DIR (default db/pglite-data). Zero-setup local
 *                         development and tests. It is a dev dependency only.
 *
 * Both sit behind the small `Db` interface, so the rest of the code only sees
 * `query`, `exec` and `transaction`. If the schema is missing on first use it is
 * created from db/schema.sql and seeded.
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config, ROOT_DIR } from '../config.ts';

export type Row = Record<string, any>;

export interface Db {
  /** Run one statement with $1..$n parameters and return its rows. */
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
  /** Run a script of several statements (no parameters). */
  exec(sql: string): Promise<void>;
}

const sqlFile = (name: string) => fs.readFileSync(path.join(ROOT_DIR, 'db', name), 'utf-8');

// Postgres type OIDs we parse ourselves so both drivers return the same JS values.
const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082, TIMESTAMP: 1114, TIMESTAMPTZ: 1184 };
const toIso = (v: string) => new Date(v).toISOString();
const PARSERS: Record<number, (v: string) => unknown> = {
  [OID.INT8]: v => Number(v),             // counts, identity ids (well within 2^53)
  [OID.NUMERIC]: v => Number(v),          // KES amounts and percentages
  [OID.DATE]: v => v,                     // keep calendar dates as 'YYYY-MM-DD'
  [OID.TIMESTAMP]: v => toIso(v + 'Z'),
  [OID.TIMESTAMPTZ]: toIso,               // ISO-8601 strings, as the API contract uses
};

interface Driver {
  db: Db;
  transaction<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// pg (real server)
// ---------------------------------------------------------------------------
function pgDriver(url: string): Driver {
  for (const [oid, parse] of Object.entries(PARSERS)) pg.types.setTypeParser(Number(oid), parse);
  const pool = new pg.Pool({ connectionString: url, max: config.dbPoolSize });
  const wrap = (c: pg.Pool | pg.PoolClient): Db => ({
    query: async <T>(text: string, params: unknown[] = []) => (await c.query(text, params)).rows as T[],
    exec: async (sql: string) => { await c.query(sql); },
  });
  return {
    db: wrap(pool),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// ---------------------------------------------------------------------------
// PGlite (embedded Postgres, dev/test)
// ---------------------------------------------------------------------------
async function pgliteDriver(dataDir: string): Promise<Driver> {
  let PGlite: typeof import('@electric-sql/pglite').PGlite;
  try {
    ({ PGlite } = await import('@electric-sql/pglite'));
  } catch {
    throw new Error('DATABASE_URL is not set and @electric-sql/pglite is not installed. Set DATABASE_URL to a Postgres server.');
  }
  if (!dataDir.startsWith('memory://')) fs.mkdirSync(dataDir, { recursive: true });
  const lite = new PGlite(dataDir, { parsers: PARSERS });
  type Q = { query: typeof lite.query; exec: typeof lite.exec };
  const wrap = (c: Q): Db => ({
    query: async <T>(text: string, params: unknown[] = []) => (await c.query<T>(text, params)).rows,
    exec: async (sql: string) => { await c.exec(sql); },
  });
  // PGlite has a single connection: queue transactions so they never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    db: wrap(lite),
    transaction<T>(fn: (db: Db) => Promise<T>) {
      const run = queue.then(() => lite.transaction(tx => fn(wrap(tx as unknown as Q))));
      queue = run.catch(() => {});
      return run;
    },
    close: () => lite.close(),
  };
}

// ---------------------------------------------------------------------------
// Shared instance
// ---------------------------------------------------------------------------
let driverPromise: Promise<Driver> | null = null;

async function openDriver(): Promise<Driver> {
  const driver = config.databaseUrl ? pgDriver(config.databaseUrl) : await pgliteDriver(config.pgliteDir);
  const [{ exists }] = await driver.db.query<{ exists: boolean }>("SELECT to_regclass('public.pips') IS NOT NULL AS exists");
  if (!exists) await buildSchema(driver.db, { seed: true });
  return driver;
}

function driver(): Promise<Driver> {
  if (!driverPromise) {
    driverPromise = openDriver();
    driverPromise.catch(() => { driverPromise = null; });
  }
  return driverPromise;
}

/** The shared database handle (connects and builds the schema on first use). */
export async function getDb(): Promise<Db> {
  return (await driver()).db;
}

/**
 * Run `fn` in a transaction. Writes take a transaction-scoped advisory lock so
 * read-modify-write rules (caseload caps, one active PIP per SFID) never race.
 */
export async function transaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return (await driver()).transaction(async db => {
    await db.query('SELECT pg_advisory_xact_lock(7240001)');
    return fn(db);
  });
}

export async function closeDb(): Promise<void> {
  if (!driverPromise) return;
  const d = await driverPromise.catch(() => null);
  driverPromise = null;
  await d?.close();
}

/** Drop everything in the public schema and recreate it (optionally seeded). */
export async function buildSchema(db: Db, opts: { seed?: boolean } = {}): Promise<void> {
  await db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await db.exec(sqlFile('schema.sql'));
  if (opts.seed ?? true) {
    await db.exec(sqlFile('seed.sql'));
    await db.exec(sqlFile('sample_uploads.sql'));
  }
}

/** Rebuild the database from the schema and seed scripts. */
export async function rebuildDatabase(opts: { seed?: boolean } = {}): Promise<void> {
  await transaction(db => buildSchema(db, opts));
}

/** Re-run the sample upload batch script (staging tables only). */
export async function loadSampleUploads(db: Db): Promise<void> {
  await db.exec('DELETE FROM upload_row_errors; DELETE FROM upload_rows;');
  await db.exec(sqlFile('sample_uploads.sql'));
}
