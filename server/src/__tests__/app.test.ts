import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import { fetch as undiciFetch } from 'undici';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../app.module.js';
import { configureApp } from '../app-setup.js';
import { DatabaseService } from '../db/database.service.js';
import {
  createPinnedAgent,
  isPrivateIp,
  safeFetchJsonText,
  validatePublicUrl,
} from '../lib/safe-fetch.js';
import { ShareCleanupService } from '../share/share-cleanup.service.js';
import { ShareRepository, type NewSnippet } from '../share/share.repository.js';

function createMemoryRepo(): ShareRepository {
  const store = new Map<string, NewSnippet>();
  return {
    async insert(snippet) {
      store.set(snippet.id, snippet);
    },
    async findActive(id, now) {
      const row = store.get(id);
      if (!row || row.expiresAt <= now) return null;
      const { deleteTokenHash: _hidden, ...visible } = row;
      return { ...visible, createdAt: new Date('2026-01-01T00:00:00Z') };
    },
    async deleteWithToken(id, deleteTokenHash) {
      return store.get(id)?.deleteTokenHash === deleteTokenHash && store.delete(id);
    },
    async deleteExpired(now) {
      const expired = [...store.values()].filter((row) => row.expiresAt <= now);
      expired.forEach((row) => store.delete(row.id));
      return expired.length;
    },
  };
}

const CIPHERTEXT = 'abc-_123'.repeat(8);

function postShare(baseUrl: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}/api/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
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

  it('stores ciphertext and returns it unchanged with an expiry', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);

    const createRes = await postShare(baseUrl, { ciphertext: CIPHERTEXT, expiresIn: '1d' });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; expiresAt: string };
    expect(created.id).toMatch(/^[A-Za-z0-9_-]+$/);
    const lifetime = new Date(created.expiresAt).getTime() - Date.now();
    expect(lifetime).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(lifetime).toBeLessThanOrEqual(24 * 60 * 60 * 1000);

    const getRes = await fetch(`${baseUrl}/api/share/${created.id}`);
    expect(getRes.status).toBe(200);
    const loaded = (await getRes.json()) as Record<string, unknown>;
    expect(loaded).toMatchObject({ content: CIPHERTEXT, encrypted: true });
    expect(loaded).not.toHaveProperty('deleteTokenHash');

    expect((await fetch(`${baseUrl}/api/share/bad$id!`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/share/missing_id_123`)).status).toBe(404);
  });

  it.each([
    ['plain JSON', { ciphertext: JSON.stringify({ secret: 'x'.repeat(50) }), expiresIn: '1d' }, 400],
    ['too little data', { ciphertext: 'abc', expiresIn: '1d' }, 400],
    ['an unknown lifetime', { ciphertext: CIPHERTEXT, expiresIn: '10y' }, 400],
    ['a missing lifetime', { ciphertext: CIPHERTEXT }, 400],
    ['unknown fields', { ciphertext: CIPHERTEXT, expiresIn: '1d', title: 'Leak' }, 400],
    ['an oversized document', { ciphertext: 'a'.repeat(13_981_100), expiresIn: '1d' }, 413],
  ])('rejects %s', async (_label, body, status) => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);
    expect((await postShare(baseUrl, body)).status).toBe(status);
  });

  it('deletes a share only with its delete token', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);
    const { id, deleteToken } = (await (
      await postShare(baseUrl, { ciphertext: CIPHERTEXT, expiresIn: '7d' })
    ).json()) as { id: string; deleteToken: string };
    const url = `${baseUrl}/api/share/${id}`;
    const remove = (token?: string) =>
      fetch(url, { method: 'DELETE', headers: token ? { Authorization: `Bearer ${token}` } : {} });

    expect((await remove()).status).toBe(404);
    expect((await remove('wrong-token')).status).toBe(404);
    expect((await fetch(url)).status).toBe(200);
    expect((await remove(deleteToken)).status).toBe(204);
    expect((await fetch(url)).status).toBe(404);
  });

  it('hides expired shares at once and then removes them', async () => {
    const repo = createMemoryRepo();
    const { app, baseUrl } = await createTestServer({ repo });
    apps.push(app);
    await repo.insert({
      id: 'expired1',
      content: CIPHERTEXT,
      encrypted: true,
      sizeBytes: CIPHERTEXT.length,
      deleteTokenHash: 'hash',
      expiresAt: new Date(Date.now() - 1000),
    });

    expect((await fetch(`${baseUrl}/api/share/expired1`)).status).toBe(404);
    const deleteExpired = vi.spyOn(repo, 'deleteExpired');
    await app.get(ShareCleanupService).removeExpired();
    await expect(deleteExpired.mock.results[0].value).resolves.toBe(1);
  });

  it('limits how often one client can create shares, without blocking health checks', async () => {
    const { app, baseUrl } = await createTestServer();
    apps.push(app);
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      const res = await postShare(baseUrl, { ciphertext: CIPHERTEXT, expiresIn: '1h' });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([...Array(10).fill(201), 429]);
    expect((await fetch(`${baseUrl}/api/health`)).status).toBe(200);
  });

  it('hides internal DB errors behind a generic 500 response', async () => {
    const brokenRepo = createMemoryRepo();
    brokenRepo.insert = async () => {
      throw new Error('password authentication failed for user inspector');
    };
    const { app, baseUrl } = await createTestServer({ repo: brokenRepo });
    apps.push(app);

    const res = await postShare(baseUrl, { ciphertext: CIPHERTEXT, expiresIn: '1d' });
    expect(res.status).toBe(500);
    const body = (await res.json()) as { message: string };
    expect(body.message).toBe('Internal server error');
  });
});
