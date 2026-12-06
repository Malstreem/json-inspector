import { describe, expect, it } from 'vitest';
import { createApp, type SnippetRepository, type StoredSnippet } from '../app.js';
import { isPrivateIp, safeFetchJsonText, validatePublicUrl } from '../lib/safe-fetch.js';

function createMemoryRepo(): SnippetRepository {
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

describe('Hono API routes', () => {
  it('reports real database status on /api/health', async () => {
    const healthyApp = createApp({ repo: createMemoryRepo(), checkHealth: async () => true });
    const okRes = await healthyApp.request('/api/health');
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      ok: true,
      service: 'json-inspector-server',
      database: 'connected',
    });

    const downApp = createApp({ repo: createMemoryRepo(), checkHealth: async () => false });
    const downRes = await downApp.request('/api/health');
    expect(downRes.status).toBe(503);
  });

  it('creates, fetches, and validates shared snippets', async () => {
    const app = createApp({ repo: createMemoryRepo(), checkHealth: async () => true });

    const createRes = await app.request('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Demo', data: { hello: 'postgres' } }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; sizeBytes: number };
    expect(created.id).toMatch(/^[A-Za-z0-9_-]+$/);

    const getRes = await app.request(`/api/share/${created.id}`);
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as { title: string; data: unknown };
    expect(fetched.title).toBe('Demo');
    expect(fetched.data).toEqual({ hello: 'postgres' });

    const badIdRes = await app.request('/api/share/bad$id!');
    expect(badIdRes.status).toBe(400);

    const missingRes = await app.request('/api/share/missing_id_123');
    expect(missingRes.status).toBe(404);
  });

  it('hides internal DB errors behind a generic 500 response', async () => {
    const brokenRepo: SnippetRepository = {
      async insert() {
        throw new Error('password authentication failed for user inspector');
      },
      async findById() {
        return null;
      },
    };
    const app = createApp({ repo: brokenRepo, checkHealth: async () => true });
    const res = await app.request('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { a: 1 } }),
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
  });
});
