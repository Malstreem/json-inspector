import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024; // 5MB

export class SafeFetchError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SafeFetchError';
    this.status = status;
  }
}

/**
 * Returns true if an IPv4 or IPv6 address belongs to a private, loopback, or link-local range.
 */
export function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase();

  // Strip IPv4-mapped IPv6 prefix (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIp(normalized.slice(7));
  }

  const version = isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Cloud metadata / link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // Unique local
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // Link-local fe80::/10
    }
    return false;
  }

  return true;
}

/**
 * Validates that a URL uses http/https and does not target localhost or private network IPs.
 */
export async function validatePublicUrl(
  rawUrl: string,
  resolveHost: (hostname: string) => Promise<string[]> = async (hostname) => {
    const records = await lookup(hostname, { all: true });
    return records.map((r) => r.address);
  }
): Promise<URL> {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('Invalid URL', 400);
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new SafeFetchError('Only http/https URLs are allowed', 400);
  }

  const hostname = target.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new SafeFetchError('Private or local hosts are not allowed', 403);
  }

  if (isIP(hostname) !== 0) {
    if (isPrivateIp(hostname)) {
      throw new SafeFetchError('Private or local IP addresses are not allowed', 403);
    }
    return target;
  }

  let addresses: string[];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new SafeFetchError('Could not resolve target hostname', 502);
  }

  if (addresses.length === 0 || addresses.some(isPrivateIp)) {
    throw new SafeFetchError('Target resolves to a private or local IP address', 403);
  }

  return target;
}

/**
 * Reads a fetch Response body up to `maxBytes` to prevent unbounded memory buffering.
 */
async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new SafeFetchError(`Remote response exceeds ${maxBytes} byte limit`, 413);
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new SafeFetchError(`Remote response exceeds ${maxBytes} byte limit`, 413);
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export async function safeFetchJsonText(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    maxBytes?: number;
    fetchImpl?: typeof fetch;
    resolveHost?: (hostname: string) => Promise<string[]>;
  }
): Promise<{ status: number; ok: boolean; body: string }> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  const fetchImpl = options?.fetchImpl ?? fetch;

  const target = await validatePublicUrl(rawUrl, options?.resolveHost);

  let response: Response;
  try {
    response = await fetchImpl(target.toString(), {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err instanceof SafeFetchError) throw err;
    const message = err instanceof Error ? err.message : 'Fetch failed';
    throw new SafeFetchError(message, 502);
  }

  const body = await readBoundedText(response, maxBytes);
  return {
    status: response.status,
    ok: response.ok,
    body,
  };
}
