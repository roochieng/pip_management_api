/**
 * SQLite connection (Node's built-in `node:sqlite`, no native build step).
 *
 * The database file is generated from db/schema.sql + db/seed.sql +
 * db/sample_uploads.sql. If it does not exist when the API starts it is built
 * automatically, so a fresh clone runs with `npm install && npm run dev`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ROOT_DIR } from '../config.ts';

const sqlFile = (name: string) => fs.readFileSync(path.join(ROOT_DIR, 'db', name), 'utf-8');

export type Db = DatabaseSync;

/** Create (or recreate) a database file from the schema and seed scripts. */
export function buildDatabase(dbPath: string, opts: { seed?: boolean } = {}): void {
  const seed = opts.seed ?? true;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix);
  }
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(sqlFile('schema.sql'));
    if (seed) {
      db.exec(sqlFile('seed.sql'));
      db.exec(sqlFile('sample_uploads.sql'));
    }
    const problems = db.prepare('PRAGMA foreign_key_check;').all();
    if (problems.length) {
      throw new Error(`Foreign key violations after build: ${JSON.stringify(problems)}`);
    }
  } finally {
    db.close();
  }
}

/** Re-run the sample upload batch script (staging tables only). */
export function loadSampleUploads(db: Db): void {
  db.exec('DELETE FROM upload_row_errors; DELETE FROM upload_rows;');
  db.exec(sqlFile('sample_uploads.sql'));
}

let instance: Db | null = null;

/** Shared connection, opened (and built if missing) on first use. */
export function getDb(): Db {
  if (!instance) {
    if (!fs.existsSync(config.dbPath)) buildDatabase(config.dbPath);
    instance = new DatabaseSync(config.dbPath);
    instance.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  }
  return instance;
}

/** Close the shared connection (used by reset and tests). */
export function closeDb(): void {
  instance?.close();
  instance = null;
}

/** Run `fn` inside a transaction; rolls back if it throws. */
export function transaction<T>(fn: (db: Db) => T): T {
  const db = getDb();
  db.exec('BEGIN');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
