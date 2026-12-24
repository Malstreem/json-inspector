/**
 * Client helpers for talking to the JSON Inspector backend API.
 */

import { decryptText, encryptText } from './share-crypto';

export function getApiBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const configured = env?.VITE_API_BASE_URL?.trim();
  return configured ? configured.replace(/\/+$/, '') : '';
}

const MAX_SHARE_BYTES = 10 * 1024 * 1024;

export type ShareLifetime = '1h' | '1d' | '7d' | '30d';

export interface CreatedShare {
  id: string;
  /** Decryption key. Belongs in the link's fragment and must never be sent to the server. */
  key: string;
  deleteToken: string;
  expiresAt: string;
}

async function createApiError(response: Response, fallback: string): Promise<Error> {
  if (response.status === 429) {
    return new Error('Too many requests. Please wait a minute and try again.');
  }
  if ([502, 503, 504].includes(response.status)) {
    // Sent by whatever sits in front of the API when the API itself is down.
    return new Error('The sharing server is unavailable right now. Please try again later.');
  }
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  return new Error(payload?.error ?? `${fallback} (HTTP ${response.status})`);
}

/** Encrypts the document here, then uploads only the ciphertext. */
export async function createEncryptedShare(
  jsonContent: string,
  expiresIn: ShareLifetime,
  fetchImpl: typeof fetch = fetch
): Promise<CreatedShare> {
  if (new TextEncoder().encode(jsonContent).length > MAX_SHARE_BYTES) {
    throw new Error('Document is too large to share (limit 10 MB).');
  }

  const { ciphertext, key } = await encryptText(jsonContent);
  const response = await fetchImpl(`${getApiBaseUrl()}/api/share`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ciphertext, expiresIn }),
  });
  if (!response.ok) throw await createApiError(response, 'Could not create the share');

  const created = (await response.json()) as Omit<CreatedShare, 'key'>;
  return { ...created, key };
}

/** Downloads a share and decrypts it here. Shares made before encryption need no key. */
export async function loadShare(
  id: string,
  key: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const response = await fetchImpl(`${getApiBaseUrl()}/api/share/${encodeURIComponent(id)}`);
  if (!response.ok) throw await createApiError(response, 'Could not load the share');

  const payload = (await response.json()) as { content: string; encrypted: boolean };
  if (!payload.encrypted) return payload.content;
  if (!key) {
    throw new Error('This link is missing its decryption key. Ask for the complete link.');
  }
  return decryptText(payload.content, key);
}

export async function deleteShare(
  id: string,
  deleteToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const response = await fetchImpl(`${getApiBaseUrl()}/api/share/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deleteToken}` },
  });
  // 404 means it is already gone, which is what the caller wanted.
  if (!response.ok && response.status !== 404) {
    throw await createApiError(response, 'Could not delete the share');
  }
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
