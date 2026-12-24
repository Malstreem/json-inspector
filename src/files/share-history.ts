/**
 * Remembers the delete tokens of shares created in this browser, so they can be deleted later.
 * Decryption keys are deliberately not kept here.
 */

export interface OwnedShare {
  id: string;
  deleteToken: string;
  createdAt: string;
  expiresAt: string;
}

const STORAGE_KEY = 'json-inspector:shares';

function isOwnedShare(value: unknown): value is OwnedShare {
  if (typeof value !== 'object' || value === null) return false;
  const share = value as Record<string, unknown>;
  return ['id', 'deleteToken', 'createdAt', 'expiresAt'].every((field) => typeof share[field] === 'string');
}

function write(shares: OwnedShare[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(shares));
  } catch {
    // Storage may be full or blocked. The share itself still works.
  }
}

/** Returns shares that have not expired, newest first. */
export function listOwnedShares(now = new Date()): OwnedShare[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter(isOwnedShare).filter((share) => new Date(share.expiresAt) > now);
  } catch {
    return [];
  }
}

export function rememberShare(share: OwnedShare): void {
  write([share, ...listOwnedShares()]);
}

export function forgetShare(id: string): void {
  write(listOwnedShares().filter((share) => share.id !== id));
}
