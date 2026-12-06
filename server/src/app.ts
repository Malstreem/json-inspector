import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { DEFAULTS, HTTP_STATUS, LIMITS, PATTERNS } from './constants.js';
import { isUniqueViolation, SafeFetchError } from './lib/errors.js';
import { safeFetchJsonText } from './lib/safe-fetch.js';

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
  title: z.string().trim().min(1).max(LIMITS.MAX_TITLE_LENGTH).optional(),
  data: z.unknown().refine((val) => val !== undefined, {
    message: 'JSON data is required',
  }),
});

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono();
  const fetchJson = deps.fetchJsonText ?? safeFetchJsonText;
  const corsOrigin = deps.corsOrigin ?? process.env.CORS_ORIGIN ?? DEFAULTS.CORS_ORIGIN;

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
      return c.json({ error: err.message }, err.status);
    }
    console.error('Unhandled API error:', err);
    return c.json({ error: 'Internal server error' }, HTTP_STATUS.INTERNAL_SERVER_ERROR);
  });

  app.get('/api/health', async (c) => {
    const dbOk = await deps.checkHealth();
    if (!dbOk) {
      return c.json(
        { ok: false, service: DEFAULTS.SERVICE_NAME, database: 'unreachable' },
        HTTP_STATUS.SERVICE_UNAVAILABLE
      );
    }
    return c.json(
      { ok: true, service: DEFAULTS.SERVICE_NAME, database: 'connected' },
      HTTP_STATUS.OK
    );
  });

  app.post(
    '/api/share',
    bodyLimit({
      maxSize: LIMITS.MAX_SHARE_BYTES,
      onError: (c) => c.json({ error: 'Payload exceeds 10MB limit' }, HTTP_STATUS.PAYLOAD_TOO_LARGE),
    }),
    async (c) => {
      const rawText = await c.req.text();
      const sizeBytes = Buffer.byteLength(rawText, 'utf8');

      let rawBody: unknown;
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return c.json({ error: 'Invalid JSON body' }, HTTP_STATUS.BAD_REQUEST);
      }

      const parsed = shareSchema.safeParse(rawBody);
      if (!parsed.success) {
        return c.json(
          { error: 'Invalid request body', details: parsed.error.flatten() },
          HTTP_STATUS.BAD_REQUEST
        );
      }

      for (let attempt = 0; attempt < LIMITS.ID_GENERATION_RETRIES; attempt++) {
        const id = randomBytes(LIMITS.SHARE_ID_BYTES).toString('base64url');
        try {
          await deps.repo.insert({
            id,
            title: parsed.data.title ?? null,
            data: parsed.data.data,
            sizeBytes,
          });
          return c.json({ id, sizeBytes }, HTTP_STATUS.CREATED);
        } catch (err) {
          if (isUniqueViolation(err) && attempt < LIMITS.ID_GENERATION_RETRIES - 1) continue;
          throw err;
        }
      }

      return c.json({ error: 'Could not allocate unique snippet ID' }, HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }
  );

  app.get('/api/share/:id', async (c) => {
    const id = c.req.param('id');
    if (!PATTERNS.SHARE_ID.test(id)) {
      return c.json({ error: 'Invalid snippet ID format' }, HTTP_STATUS.BAD_REQUEST);
    }

    const row = await deps.repo.findById(id);
    if (!row) {
      return c.json({ error: 'Snippet not found' }, HTTP_STATUS.NOT_FOUND);
    }

    return c.json(
      {
        id: row.id,
        title: row.title,
        data: row.data,
        sizeBytes: row.sizeBytes,
        createdAt: row.createdAt,
      },
      HTTP_STATUS.OK
    );
  });

  app.get('/api/fetch', async (c) => {
    const rawUrl = c.req.query('url');
    if (!rawUrl) {
      return c.json({ error: 'Missing url query parameter' }, HTTP_STATUS.BAD_REQUEST);
    }

    const result = await fetchJson(rawUrl);
    return c.json(result, HTTP_STATUS.OK);
  });

  return app;
}
