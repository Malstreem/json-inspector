// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  stringToBase64Url,
  base64UrlToString,
  createShareUrl,
  createEncryptedShareUrl,
  getJsonFromHash,
  getShareIdFromUrl,
  getShareKeyFromHash,
} from '../url-share';

describe('url-share', () => {
  it('round-trips string through URL-safe base64', () => {
    const original = JSON.stringify({ hello: 'world', special: '⚡✨üöä' });
    const encoded = stringToBase64Url(original);
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('=');

    const decoded = base64UrlToString(encoded);
    expect(decoded).toBe(original);
  });

  it('generates shareable url with hash', () => {
    const json = '{"foo": "bar"}';
    const result = createShareUrl(json);
    expect(result.isTooLarge).toBe(false);
    expect(result.url).toContain('#data=');
  });

  it('marks payloads exceeding limit as too large', () => {
    const bigString = 'x'.repeat(70 * 1024);
    const result = createShareUrl(bigString);
    expect(result.isTooLarge).toBe(true);
  });

  it('reads and decodes valid JSON from hash', () => {
    const data = JSON.stringify({ active: true, count: 5 });
    const hash = `#data=${stringToBase64Url(data)}`;
    const parsed = getJsonFromHash(hash);
    expect(parsed).toBe(data);
  });

  it('returns null for missing or invalid hash', () => {
    expect(getJsonFromHash('')).toBeNull();
    expect(getJsonFromHash('#other-hash')).toBeNull();
    expect(getJsonFromHash('#data=invalid-base64---')).toBeNull();
  });

  it('parses and builds short backend share URLs', () => {
    expect(getShareIdFromUrl('?s=abc_123-XY')).toBe('abc_123-XY');
    expect(getShareIdFromUrl('?s=bad$id')).toBeNull();
    expect(getShareIdFromUrl('')).toBeNull();

    const key = 'k'.repeat(43);
    const url = createEncryptedShareUrl('abc12345', key, 'http://localhost:3000/#data=old');
    expect(url).toBe(`http://localhost:3000/?s=abc12345#key=${key}`);
    expect(getShareKeyFromHash(new URL(url).hash)).toBe(key);
    expect(getShareKeyFromHash('#key=tooshort')).toBeNull();
    expect(getJsonFromHash(new URL(url).hash)).toBeNull();
  });
});
