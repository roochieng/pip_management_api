/**
 * Build (or rebuild) the database: drops the public schema, recreates it from
 * db/schema.sql and loads the seed data.
 *
 *   npm run db:build              # schema + seed data + sample upload batch
 *   npm run db:build -- --no-seed # schema only
 *
 * Uses DATABASE_URL when set, otherwise the local PGlite data directory.
 */
import { config } from '../config.ts';
import { closeDb, getDb, rebuildDatabase } from './connection.ts';

const seed = !process.argv.includes('--no-seed');
await rebuildDatabase({ seed });

const db = await getDb();
const tables = await db.query<{ name: string }>(
  "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
);
const target = config.databaseUrl ? config.databaseUrl.replace(/\/\/[^@]*@/, '//***@') : `PGlite (${config.pgliteDir})`;
console.log(`Database built: ${target}\n`);
console.log(`${'TABLE'.padEnd(24)} ROWS`);
console.log('-'.repeat(32));
for (const { name } of tables) {
  const [{ n }] = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${name}`);
  console.log(`${name.padEnd(24)} ${n}`);
}
await closeDb();
