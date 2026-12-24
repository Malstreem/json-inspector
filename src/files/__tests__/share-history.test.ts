// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetShare, listOwnedShares, rememberShare } from '../share-history';

const share = (id: string, expiresAt: string) => ({
  id,
  deleteToken: `token-${id}`,
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt,
});

describe('share-history', () => {
  beforeEach(() => localStorage.clear());

  it('lists unexpired shares newest first and forgets deleted ones', () => {
    rememberShare(share('expired', '2020-01-01T00:00:00Z'));
    rememberShare(share('older', '2999-01-01T00:00:00Z'));
    rememberShare(share('newer', '2999-01-01T00:00:00Z'));
    expect(listOwnedShares().map(({ id }) => id)).toEqual(['newer', 'older']);

    forgetShare('older');
    expect(listOwnedShares().map(({ id }) => id)).toEqual(['newer']);
  });

  it('ignores damaged storage', () => {
    localStorage.setItem('json-inspector:shares', 'not json');
    expect(listOwnedShares()).toEqual([]);
    localStorage.setItem('json-inspector:shares', '[null, {"id": 1}]');
    expect(listOwnedShares()).toEqual([]);
  });
});
