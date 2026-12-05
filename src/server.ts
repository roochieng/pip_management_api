import { createApp } from './app.ts';
import { config } from './config.ts';
import { closeDb, getDb } from './db/connection.ts';
import { autoAssignCoaches } from './services/pips.ts';

const dbTarget = config.databaseUrl
  ? `PostgreSQL ${config.databaseUrl.replace(/\/\/([^:/@]+):[^@]*@/, '//$1:****@')}`
  : `embedded PGlite (${config.pgliteDir}) - set DATABASE_URL to use a PostgreSQL server`;

async function main() {
  await getDb(); // connect (and build the schema on first run)

  // Fill any coach gaps left in the data (idempotent: assigns only where an
  // eligible coach has capacity).
  const { result } = await autoAssignCoaches();
  if (result?.assigned) console.log(`Auto-assigned coaches to ${result.assigned} PIP(s).`);

  const server = createApp().listen(config.port, () => {
    console.log(`PIP Management API listening on http://localhost:${config.port}`);
    console.log(`Database: ${dbTarget}`);
    console.log(`CORS origins: ${config.corsOrigins.join(', ')}`);
  });

  const shutdown = () => server.close(() => { closeDb().finally(() => process.exit(0)); });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Failed to start:', err);
  process.exit(1);
});
