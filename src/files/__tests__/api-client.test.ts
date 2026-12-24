import { describe, expect, it, vi } from 'vitest';
import { createEncryptedShare, deleteShare, fetchViaProxy, loadShare } from '../api-client';

describe('api-client', () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

  it('uploads only ciphertext and restores the exact text with the key', async () => {
    const source = '{ "secret": 12345678901234567890, "a": 1.0, "emoji": "✨" }';
    const created = { id: 'abc12345', deleteToken: 'token', expiresAt: '2030-01-01T00:00:00Z' };
    const fetchMock = vi.fn().mockResolvedValueOnce(json(created, 201));

    const share = await createEncryptedShare(source, '7d', fetchMock as unknown as typeof fetch);
    expect(share).toMatchObject(created);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { ciphertext: string };
    expect(Object.keys(body).sort()).toEqual(['ciphertext', 'expiresIn']);
    expect(`${url}${String(init.body)}`).not.toContain(share.key);
    expect(atob(body.ciphertext.replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('secret');

    const respond = () => Promise.resolve(json({ content: body.ciphertext, encrypted: true }));
    const load = (key: string | null) => loadShare('abc12345', key, respond as unknown as typeof fetch);
    await expect(load(share.key)).resolves.toBe(source);
    await expect(load('A'.repeat(43))).rejects.toThrow(/could not decrypt/i);
    await expect(load(null)).rejects.toThrow(/missing its decryption key/i);
  });

  it('still loads shares created before encryption', async () => {
    const respond = () => Promise.resolve(json({ content: '{"old":true}', encrypted: false }));
    await expect(loadShare('abc12345', null, respond as unknown as typeof fetch)).resolves.toBe('{"old":true}');
  });

  it('sends the delete token in a header and treats an already deleted share as done', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ error: 'gone' }, 404))
      .mockResolvedValueOnce(json({}, 429));
    const remove = () => deleteShare('abc12345', 'token', fetchMock as unknown as typeof fetch);

    await remove();
    expect(fetchMock).toHaveBeenCalledWith('/api/share/abc12345', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token' },
    });
    await remove();
    await expect(remove()).rejects.toThrow(/too many requests/i);
  });

  it('fetches remote URLs via /api/fetch proxy', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ status: 200, ok: true, body: '{"a":1}' }), { status: 200 })
    );

    const res = await fetchViaProxy('https://api.example.com/test.json', fetchMock as unknown as typeof fetch);
    expect(res).toEqual({ status: 200, ok: true, body: '{"a":1}' });
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      '/api/fetch?url=https%3A%2F%2Fapi.example.com%2Ftest.json'
    );
  });
});
