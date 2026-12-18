import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { configureApp } from '../app-setup.js';
import { DatabaseService } from '../db/database.service.js';
import { isPrivateIp, safeFetchJsonText, validatePublicUrl } from '../lib/safe-fetch.js';
import { ShareRepository, type StoredSnippet } from '../share/share.repository.js';

function createMemoryRepo(): ShareRepository {
  const store = new Map<string, StoredSnippet>();
  return {
    async insert(snippet) {
      store.set(snippet.id, { ...snippet, createdAt: new Date('2026-01-01T00:00:00Z') });
    },
    async findById(id) {
      return store.get(id) ?? null;
    },
  };
}

async function createTestServer(opts?: {
  dbHealthy?: boolean;
  repo?: ShareRepository;
}) {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(DatabaseService)
    .useValue({
      checkHealth: async () => opts?.dbHealthy ?? true,
    })
    .overrideProvider(ShareRepository)
    .useValue(opts?.repo ?? createMemoryRepo())
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();
  return { app, baseUrl };
}

describe('isPrivateIp & validatePublicUrl (SSRF protection)', () => {
  it('detects private, loopback, and metadata IPs', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.0.0.5')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('192.168.1.1')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true);
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('93.184.216.34')).toBe(false);
  });

  it('rejects localhost, private IPs, and DNS resolutions to private IPs', async () => {
    await expect(validatePublicUrl('http://localhost:5432')).rejects.toThrow(/not allowed/i);
    await expect(validatePublicUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/not allowed/i);
    await expect(validatePublicUrl('file:///etc/passwd')).rejects.toThrow(/http\/https/i);
    await expect(
      validatePublicUrl('https://evil.example.com', async () => ['10.0.0.1'])
    ).rejects.toThrow(/private/i);
  });

  it('allows public hosts and enforces response size cap', async () => {
    const okResult = await safeFetchJsonText('https://api.example.com/data.json', {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
    });
    expect(okResult).toEqual({ status: 200, ok: true, body: '{"ok":true}' });

    await expect(
      safeFetchJsonText('https://api.example.com/huge.json', {
        maxBytes: 10,
        resolveHost: async () => ['93.184.216.34'],
        fetchImpl: async () => new Response('{"too_large":true}', { status: 200 }),
      })
    ).rejects.toThrow(/exceeds/i);
  });
});

describe('NestJS API routes', () => {
  const apps: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop()!;
      await app.close();
    }
  });

  it('reports real database status on /api/health', async () => {
    const healthy = await createTestServer({ dbHealthy: true });
    apps.push(healthy.app);
    const okRes = await fetch(`${healthy.baseUrl}/api/health`);
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      ok: true,
      service: 'json-inspector-server',
      database: 'connected',
    });

    const down = await createTestServer({ dbHealthy: false });
    apps.push(down.app);
    const downRes = await fetch(`${down.baseUrl}/api/health`);
    expect(downRes.status).toBe(503);
  });

  it('creates, fetches, and validates shared snippets', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);

    const createRes = await fetch(`${baseUrl}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Demo', data: { hello: 'nestjs' } }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; sizeBytes: number };
    expect(created.id).toMatch(/^[A-Za-z0-9_-]+$/);

    const getRes = await fetch(`${baseUrl}/api/share/${created.id}`);
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as { title: string; data: unknown };
    expect(fetched.title).toBe('Demo');
    expect(fetched.data).toEqual({ hello: 'nestjs' });

    const invalidBodyRes = await fetch(`${baseUrl}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Missing data' }),
    });
    expect(invalidBodyRes.status).toBe(400);

    const badIdRes = await fetch(`${baseUrl}/api/share/bad$id!`);
    expect(badIdRes.status).toBe(400);

    const missingRes = await fetch(`${baseUrl}/api/share/missing_id_123`);
    expect(missingRes.status).toBe(404);
  });

  it('hides internal DB errors behind a generic 500 response', async () => {
    const brokenRepo: ShareRepository = {
      async insert() {
        throw new Error('password authentication failed for user inspector');
      },
      async findById() {
        return null;
      },
    };
    const { app, baseUrl } = await createTestServer({ repo: brokenRepo });
    apps.push(app);

    const res = await fetch(`${baseUrl}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { a: 1 } }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe('Internal server error');
  });
});
