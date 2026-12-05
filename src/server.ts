import { createApp } from './app.ts';
import { config } from './config.ts';
import { getDb } from './db/connection.ts';
import { autoAssignCoaches } from './services/pips.ts';

getDb(); // open (and build on first run)

// Fill any coach gaps left in the data (idempotent: assigns only where an
// eligible coach has capacity).
const { result } = autoAssignCoaches();
if (result?.assigned) console.log(`Auto-assigned coaches to ${result.assigned} PIP(s).`);

createApp().listen(config.port, () => {
  console.log(`PIP Management API listening on http://localhost:${config.port}`);
  console.log(`Database: ${config.dbPath}`);
  console.log(`CORS origins: ${config.corsOrigins.join(', ')}`);
});
