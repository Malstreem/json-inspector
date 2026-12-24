/**
 * Encrypts shared documents in the browser, so the server only ever stores ciphertext.
 *
 * AES-GCM keeps the text secret and also detects tampering: decrypting altered data, or using
 * the wrong key, fails instead of returning garbage. The key travels only in the link's
 * `#fragment`, which browsers never send to a server.
 */

import { base64UrlToBytes, bytesToBase64Url } from './url-share';

const ALGORITHM = 'AES-GCM';
const KEY_BITS = 256;
const IV_BYTES = 12;

function getCrypto(): SubtleCrypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Encrypted sharing needs a secure (https) page.');
  }
  return globalThis.crypto.subtle;
}

export async function encryptText(text: string): Promise<{ ciphertext: string; key: string }> {
  const subtle = getCrypto();
  const key = await subtle.generateKey({ name: ALGORITHM, length: KEY_BITS }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await subtle.encrypt({ name: ALGORITHM, iv }, key, new TextEncoder().encode(text));

  // The IV is not secret, but decryption needs it, so it is stored in front of the data.
  const packed = new Uint8Array(IV_BYTES + encrypted.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(encrypted), IV_BYTES);

  return {
    ciphertext: bytesToBase64Url(packed),
    key: bytesToBase64Url(new Uint8Array(await subtle.exportKey('raw', key))),
  };
}

export async function decryptText(ciphertext: string, key: string): Promise<string> {
  const subtle = getCrypto();
  try {
    const packed = base64UrlToBytes(ciphertext);
    const cryptoKey = await subtle.importKey('raw', base64UrlToBytes(key), ALGORITHM, false, ['decrypt']);
    const decrypted = await subtle.decrypt(
      { name: ALGORITHM, iv: packed.subarray(0, IV_BYTES) },
      cryptoKey,
      packed.subarray(IV_BYTES)
    );
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(decrypted);
  } catch {
    throw new Error('Could not decrypt this share. The link may be incomplete.');
  }
}
