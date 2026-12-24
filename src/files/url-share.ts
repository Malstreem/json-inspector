/**
 * Encodes and decodes JSON documents in the URL hash for easy sharing.
 */

const HASH_PREFIX = '#data=';
const MAX_SHARE_PAYLOAD_BYTES = 64 * 1024; // 64 KB limit for safe browser URLs

/** Matches a 256-bit key in base64url, as placed in the fragment of encrypted share links. */
const KEY_HASH_PATTERN = /^#key=([A-Za-z0-9_-]{43})$/;

/**
 * Encode bytes to URL-safe base64.
 */
export function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000; // Stay below the engine's limit on call arguments
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Encode a string to URL-safe base64.
 */
export function stringToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

/**
 * Decode URL-safe base64 to bytes.
 */
export function base64UrlToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Decode a URL-safe base64 string.
 */
export function base64UrlToString(base64url: string): string {
  return new TextDecoder().decode(base64UrlToBytes(base64url));
}

/**
 * Generate a shareable URL containing the JSON payload in its hash.
 */
export function createShareUrl(jsonContent: string): { url: string; byteLength: number; isTooLarge: boolean } {
  const byteLength = new TextEncoder().encode(jsonContent).length;
  if (byteLength > MAX_SHARE_PAYLOAD_BYTES) {
    return { url: '', byteLength, isTooLarge: true };
  }

  const encoded = stringToBase64Url(jsonContent);
  const url = new URL(window.location.href);
  url.searchParams.delete('s'); // The document is in the hash, not on the server
  url.hash = `data=${encoded}`;
  return { url: url.toString(), byteLength, isTooLarge: false };
}

/**
 * Read and decode JSON content from the current window hash, if present.
 */
export function getJsonFromHash(hash: string = window.location.hash): string | null {
  if (!hash.startsWith(HASH_PREFIX) && !hash.startsWith('#json=')) {
    return null;
  }

  const encoded = hash.startsWith(HASH_PREFIX)
    ? hash.slice(HASH_PREFIX.length)
    : hash.slice('#json='.length);

  if (!encoded) return null;

  try {
    const decoded = base64UrlToString(encoded);
    // Validate it parses as JSON
    JSON.parse(decoded);
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Extract a backend snippet ID (`?s=<id>`) from the current URL search string.
 */
export function getShareIdFromUrl(search: string = window.location.search): string | null {
  const params = new URLSearchParams(search);
  const id = params.get('s')?.trim();
  return id && /^[A-Za-z0-9_-]{6,32}$/.test(id) ? id : null;
}

/**
 * Extract the decryption key (`#key=<key>`) of an encrypted share from the URL hash.
 */
export function getShareKeyFromHash(hash: string = window.location.hash): string | null {
  return KEY_HASH_PATTERN.exec(hash)?.[1] ?? null;
}

/**
 * Build a link to an encrypted share: `?s=<id>#key=<key>`.
 * The key sits in the hash because browsers never send that part to a server.
 */
export function createEncryptedShareUrl(
  id: string,
  key: string,
  href: string = window.location.href
): string {
  const url = new URL(href);
  url.hash = `key=${key}`;
  url.searchParams.set('s', id);
  return url.toString();
}
