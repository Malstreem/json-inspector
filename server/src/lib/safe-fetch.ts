import { lookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { Agent, fetch as undiciFetch, type RequestInit } from 'undici';
import { HTTP_STATUS, LIMITS } from '../constants.js';
import { SafeFetchError } from './errors.js';

export { SafeFetchError };

/** Hostname lookup, returning every address the name resolves to. */
export type ResolveHost = (hostname: string) => Promise<string[]>;

const BLOCKED_IPV4_RANGES: ReadonlyArray<[string, number]> = [
  ['0.0.0.0', 8], // "This" network
  ['10.0.0.0', 8], // Private
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // Loopback
  ['169.254.0.0', 16], // Link-local / cloud metadata
  ['172.16.0.0', 12], // Private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // Documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // Private
  ['198.18.0.0', 15], // Benchmarking
  ['198.51.100.0', 24], // Documentation
  ['203.0.113.0', 24], // Documentation
  ['224.0.0.0', 4], // Multicast
  ['240.0.0.0', 4], // Reserved / broadcast
];

// Exceptions inside 2000::/3, the only IPv6 block that is globally routable.
const BLOCKED_IPV6_RANGES: ReadonlyArray<[string, number]> = [
  ['2001::', 23], // Teredo and other protocol assignments
  ['2001:db8::', 32], // Documentation
  ['2002::', 16], // 6to4, embeds an IPv4 address
  ['3fff::', 20], // Documentation
];

const blockedAddresses = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4_RANGES) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of BLOCKED_IPV6_RANGES) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

/**
 * Returns true unless the address is publicly routable. Anything unrecognized counts as private.
 */
export function isPrivateIp(ip: string): boolean {
  switch (isIP(ip)) {
    case 4:
      return blockedAddresses.check(ip, 'ipv4');
    case 6:
      // Also rejects IPv4-mapped, IPv4-compatible, and NAT64 forms, which lie outside 2000::/3.
      return !globalIpv6.check(ip, 'ipv6') || blockedAddresses.check(ip, 'ipv6');
    default:
      return true;
  }
}

/**
 * Validates that a URL uses http/https and does not target localhost or private network IPs.
 * Returns the checked addresses: connect to these rather than resolving the hostname again,
 * because a second lookup may give a different answer (DNS rebinding).
 */
export async function validatePublicUrl(
  rawUrl: string,
  resolveHost: ResolveHost = async (hostname) => {
    const records = await lookup(hostname, { all: true });
    return records.map((r) => r.address);
  }
): Promise<{ url: URL; addresses: string[] }> {
  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    throw new SafeFetchError('Invalid URL', HTTP_STATUS.BAD_REQUEST);
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new SafeFetchError('Only http/https URLs are allowed', HTTP_STATUS.BAD_REQUEST);
  }

  const hostname = target.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    ['.localhost', '.local', '.internal'].some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new SafeFetchError('Private or local hosts are not allowed', HTTP_STATUS.FORBIDDEN);
  }

  if (isIP(hostname) !== 0) {
    if (isPrivateIp(hostname)) {
      throw new SafeFetchError('Private or local IP addresses are not allowed', HTTP_STATUS.FORBIDDEN);
    }
    return { url: target, addresses: [hostname] };
  }

  let addresses: string[];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new SafeFetchError('Could not resolve target hostname', HTTP_STATUS.BAD_GATEWAY);
  }

  if (addresses.length === 0 || addresses.some(isPrivateIp)) {
    throw new SafeFetchError('Target resolves to a private or local IP address', HTTP_STATUS.FORBIDDEN);
  }

  return { url: target, addresses };
}

/**
 * Creates an HTTP agent that connects only to the given addresses, without any DNS lookup.
 * The hostname is still used for the Host header and TLS certificate checks.
 */
export function createPinnedAgent(addresses: string[]): Agent {
  const records = addresses.map((address) => ({ address, family: isIP(address) }));
  const lookupPinned: LookupFunction = (_hostname, options, callback) => {
    if (options.all) {
      callback(null, records);
    } else {
      callback(null, records[0].address, records[0].family);
    }
  };
  return new Agent({ connect: { lookup: lookupPinned } });
}

interface FetchedResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<FetchedResponse>;

/**
 * Reads a fetch Response body up to `maxBytes` to prevent unbounded memory buffering.
 */
async function readBoundedText(response: FetchedResponse, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new SafeFetchError(`Remote response exceeds ${maxBytes} byte limit`, HTTP_STATUS.PAYLOAD_TOO_LARGE);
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
      throw new SafeFetchError(`Remote response exceeds ${maxBytes} byte limit`, HTTP_STATUS.PAYLOAD_TOO_LARGE);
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
    fetchImpl?: FetchImpl;
    resolveHost?: ResolveHost;
  }
): Promise<{ status: number; ok: boolean; body: string }> {
  const timeoutMs = options?.timeoutMs ?? LIMITS.FETCH_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? LIMITS.MAX_FETCH_BYTES;
  const fetchImpl = options?.fetchImpl ?? (undiciFetch as FetchImpl);

  const { url, addresses } = await validatePublicUrl(rawUrl, options?.resolveHost);
  const dispatcher = createPinnedAgent(addresses);

  try {
    const response = await fetchImpl(url.toString(), {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      dispatcher,
    });
    const body = await readBoundedText(response, maxBytes);
    return { status: response.status, ok: response.ok, body };
  } catch (err) {
    if (err instanceof SafeFetchError) throw err;
    const message = err instanceof Error ? err.message : 'Fetch failed';
    throw new SafeFetchError(message, HTTP_STATUS.BAD_GATEWAY);
  } finally {
    // Not awaited: close pending sockets without delaying the response.
    void dispatcher.destroy();
  }
}
