import { serve } from '@hono/node-server';
import { eq } from 'drizzle-orm';
import { createApp, type SnippetRepository } from './app.js';
import { DEFAULTS } from './constants.js';
import { checkDbHealth, closeDb, db } from './db/index.js';
import { sharedSnippets } from './db/schema.js';

const postgresRepo: SnippetRepository = {
  async insert(snippet) {
    await db.insert(sharedSnippets).values(snippet);
  },
  async findById(id) {
    const [row] = await db
      .select()
      .from(sharedSnippets)
      .where(eq(sharedSnippets.id, id))
      .limit(1);
    return row ?? null;
  },
};

const app = createApp({
  repo: postgresRepo,
  checkHealth: checkDbHealth,
  corsOrigin: process.env.CORS_ORIGIN?.split(',').map((o) => o.trim()).filter(Boolean),
});

const port = Number(process.env.PORT ?? DEFAULTS.PORT);
const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`JSON Inspector API listening on http://localhost:${port}`);
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nReceived ${signal}, shutting down gracefully...`);

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await closeDb();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
