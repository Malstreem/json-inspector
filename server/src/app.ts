import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { SafeFetchError, safeFetchJsonText } from './lib/safe-fetch.js';

export const MAX_SHARE_BYTES = 10 * 1024 * 1024; // 10MB
const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

export interface StoredSnippet {
  id: string;
  title: string | null;
  data: unknown;
  sizeBytes: number;
  createdAt: Date;
}

export interface SnippetRepository {
  insert(snippet: Omit<StoredSnippet, 'createdAt'>): Promise<void>;
  findById(id: string): Promise<StoredSnippet | null>;
}

export interface AppDependencies {
  repo: SnippetRepository;
  checkHealth: () => Promise<boolean>;
  fetchJsonText?: typeof safeFetchJsonText;
  corsOrigin?: string | string[];
}

const shareSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  data: z.unknown().refine((val) => val !== undefined, {
    message: 'JSON data is required',
  }),
});

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === '23505';
}

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();
  const fetchJson = deps.fetchJsonText ?? safeFetchJsonText;
  const corsOrigin = deps.corsOrigin ?? process.env.CORS_ORIGIN ?? 'http://localhost:3000';

  app.use('/api/*', logger());
  app.use(
    '/api/*',
    cors({
      origin: corsOrigin,
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    })
  );

  app.onError((err, c) => {
    if (err instanceof SafeFetchError) {
      return c.json({ error: err.message }, err.status as 400 | 403 | 413 | 502);
    }
    console.error('Unhandled API error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.get('/api/health', async (c) => {
    const dbOk = await deps.checkHealth();
    if (!dbOk) {
      return c.json({ ok: false, service: 'json-inspector-server', database: 'unreachable' }, 503);
    }
    return c.json({ ok: true, service: 'json-inspector-server', database: 'connected' });
  });

  app.post(
    '/api/share',
    bodyLimit({
      maxSize: MAX_SHARE_BYTES,
      onError: (c) => c.json({ error: 'Payload exceeds 10MB limit' }, 413),
    }),
    async (c) => {
      const rawText = await c.req.text();
      const sizeBytes = Buffer.byteLength(rawText, 'utf8');

      let rawBody: unknown;
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, 400);
      }

      const parsed = shareSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json({ error: 'Invalid request body', details: parsed.error.flatten() }, 400);
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        const id = randomBytes(6).toString('base64url');
        try {
          await deps.repo.insert({
            id,
            title: parsed.data.title ?? null,
            data: parsed.data.data,
            sizeBytes,
          });
          return c.json({ id, sizeBytes }, 201);
        } catch (err) {
          if (isUniqueViolation(err) && attempt < 2) continue;
          throw err;
        }
      }

      return c.json({ error: 'Could not allocate unique snippet ID' }, 500);
    }
  );

  app.get('/api/share/:id', async (c) => {
    const id = c.req.param('id');
    if (!SHARE_ID_PATTERN.test(id)) {
      return c.json({ error: 'Invalid snippet ID format' }, 400);
    }

    const row = await deps.repo.findById(id);
    if (!row) {
      return c.json({ error: 'Snippet not found' }, 404);
    }

    return c.json({
      id: row.id,
      title: row.title,
      data: row.data,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
    });
  });

  app.get('/api/fetch', async (c) => {
    const rawUrl = c.req.query('url');
    if (!rawUrl) {
      return c.json({ error: 'Missing url query parameter' }, 400);
    }

    const result = await fetchJson(rawUrl);
    return c.json(result);
  });

  return app;
}
