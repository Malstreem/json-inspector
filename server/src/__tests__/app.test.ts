import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { fetch as undiciFetch } from 'undici';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../app.module.js';
import { configureApp } from '../app-setup.js';
import { DatabaseService } from '../db/database.service.js';
import {
  createPinnedAgent,
  isPrivateIp,
  safeFetchJsonText,
  validatePublicUrl,
} from '../lib/safe-fetch.js';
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
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
  });

  it.each([
    '::7f00:1', // IPv4-compatible loopback
    '::ffff:7f00:1', // IPv4-mapped loopback
    '64:ff9b::7f00:1', // NAT64
    '2002:7f00:1::', // 6to4
    '2001:db8::1',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    'not-an-ip',
  ])('treats %s as non-public', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it('connects to the pinned address instead of resolving the hostname again', async () => {
    const server = createServer((req, res) => res.end(req.headers.host));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const dispatcher = createPinnedAgent(['127.0.0.1']);
    try {
      // `.invalid` never resolves, so this succeeds only if DNS is bypassed.
      const res = await undiciFetch(`http://pinned.invalid:${port}/`, { dispatcher });
      expect(await res.text()).toBe(`pinned.invalid:${port}`);
    } finally {
      await dispatcher.destroy();
      server.close();
    }
  });

  it('resolves the hostname once and never reaches a rebound loopback address', async () => {
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.end('{"internal":"secret"}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    let lookups = 0;
    try {
      // The first answer is public; any later lookup would point at the local server.
      await expect(
        safeFetchJsonText(`http://rebind.example:${port}/`, {
          timeoutMs: 300,
          resolveHost: async () => (lookups++ === 0 ? ['93.184.216.34'] : ['127.0.0.1']),
        })
      ).rejects.toMatchObject({ name: 'SafeFetchError', status: 502 });
      expect(lookups).toBe(1);
      expect(hits).toBe(0);
    } finally {
      server.close();
    }
  });

  it('reports a body that stalls past the timeout as a gateway error', async () => {
    await expect(
      safeFetchJsonText('https://api.example.com/slow.json', {
        timeoutMs: 50,
        resolveHost: async () => ['93.184.216.34'],
        fetchImpl: async (_url, init) =>
          new Response(
            new ReadableStream({
              start(controller) {
                init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
              },
            })
          ),
      })
    ).rejects.toMatchObject({ name: 'SafeFetchError', status: 502 });
  });

  it('rejects localhost, private IPs, and DNS resolutions to private IPs', async () => {
    await expect(validatePublicUrl('http://localhost:5432')).rejects.toThrow(/not allowed/i);
    await expect(validatePublicUrl('http://app.localhost:5432')).rejects.toThrow(/not allowed/i);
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
      body: JSON.stringify({ title: 'Demo', content: '{"hello":"nestjs"}' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; sizeBytes: number };
    expect(created.id).toMatch(/^[A-Za-z0-9_-]+$/);

    const getRes = await fetch(`${baseUrl}/api/share/${created.id}`);
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as { title: string; content: string };
    expect(fetched.title).toBe('Demo');
    expect(fetched.content).toBe('{"hello":"nestjs"}');

    const invalidBodyRes = await fetch(`${baseUrl}/api/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Missing content' }),
    });
    expect(invalidBodyRes.status).toBe(400);

    const badIdRes = await fetch(`${baseUrl}/api/share/bad$id!`);
    expect(badIdRes.status).toBe(400);

    const missingRes = await fetch(`${baseUrl}/api/share/missing_id_123`);
    expect(missingRes.status).toBe(404);
  });

  it('returns shared documents exactly as written', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);

    const documents = [
      '{ "zebra": 1, "id": 2, "apple": 3 }',
      '"123"',
      'null',
      '{"constructor":"x","__proto__":{"y":1},"a":1}',
      '{"big":12345678901234567890,"float":1.0}',
      '{"nul":"x\\u0000y"}',
      '['.repeat(3000) + ']'.repeat(3000),
    ];
    for (const content of documents) {
      const createRes = await fetch(`${baseUrl}/api/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      expect(createRes.status).toBe(201);
      const { id } = (await createRes.json()) as { id: string };
      const loaded = await (await fetch(`${baseUrl}/api/share/${id}`)).json();
      expect((loaded as { content: string }).content).toBe(content);
    }
  });

  it('rejects invalid and oversized documents', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);
    const post = (content: string) =>
      fetch(`${baseUrl}/api/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });

    expect((await post('{"a":')).status).toBe(400);
    expect((await post(`"${'x'.repeat(10 * 1024 * 1024)}"`)).status).toBe(413);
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
      body: JSON.stringify({ content: '{"a":1}' }),
    });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe('Internal server error');
  });
});
