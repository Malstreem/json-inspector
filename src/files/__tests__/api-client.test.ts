import { describe, expect, it, vi } from 'vitest';
import { fetchViaProxy, loadSnippetFromServer, saveSnippetToServer } from '../api-client';

describe('api-client', () => {
  it('saves and loads snippets via /api/share without altering the text', async () => {
    const source = '{ "z": 12345678901234567890, "a": 1.0 }';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'abc12345', sizeBytes: 39 }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'abc12345', content: source }), { status: 200 })
      );

    const saved = await saveSnippetToServer(source, fetchMock as unknown as typeof fetch);
    expect(saved).toEqual({ id: 'abc12345', sizeBytes: 39 });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ content: source });

    const loaded = await loadSnippetFromServer('abc12345', fetchMock as unknown as typeof fetch);
    expect(loaded).toBe(source);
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
