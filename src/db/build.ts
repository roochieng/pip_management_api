/**
 * Build (or rebuild) the SQLite database.
 *
 *   npm run db:build              # schema + seed data + sample upload batch
 *   npm run db:build -- --no-seed # schema only
 *
 * Drops and recreates the file at DB_PATH each run.
 */
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';
import { buildDatabase } from './connection.ts';

const seed = !process.argv.includes('--no-seed');
buildDatabase(config.dbPath, { seed });

const db = new DatabaseSync(config.dbPath);
const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all() as { name: string }[];
console.log(`Database built at ${config.dbPath}\n`);
console.log(`${'TABLE'.padEnd(24)} ROWS`);
console.log('-'.repeat(32));
for (const { name } of tables) {
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number };
  console.log(`${name.padEnd(24)} ${n}`);
}
db.close();
