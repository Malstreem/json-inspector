/**
 * Client helpers for talking to the JSON Inspector backend API.
 */

export function getApiBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const configured = env?.VITE_API_BASE_URL?.trim();
  return configured ? configured.replace(/\/+$/, '') : '';
}

export async function saveSnippetToServer(
  jsonContent: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ id: string; sizeBytes: number }> {
  const data: unknown = JSON.parse(jsonContent);
  const response = await fetchImpl(`${getApiBaseUrl()}/api/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error ?? `Server returned HTTP ${response.status}`);
  }

  return (await response.json()) as { id: string; sizeBytes: number };
}

export async function loadSnippetFromServer(
  id: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const response = await fetchImpl(`${getApiBaseUrl()}/api/share/${encodeURIComponent(id)}`);
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error ?? `Failed to load snippet (HTTP ${response.status})`);
  }

  const payload = (await response.json()) as { data: unknown };
  return JSON.stringify(payload.data, null, 2);
}

export async function fetchViaProxy(
  targetUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ status: number; ok: boolean; body: string }> {
  const endpoint = `${getApiBaseUrl()}/api/fetch?url=${encodeURIComponent(targetUrl)}`;
  const response = await fetchImpl(endpoint);
  const payload = (await response.json().catch(() => null)) as
    | { status?: number; ok?: boolean; body?: string; error?: string }
    | null;

  if (!response.ok || !payload || typeof payload.body !== 'string') {
    throw new Error(payload?.error ?? `Proxy returned HTTP ${response.status}`);
  }

  return {
    status: payload.status ?? response.status,
    ok: payload.ok ?? response.ok,
    body: payload.body,
  };
}
