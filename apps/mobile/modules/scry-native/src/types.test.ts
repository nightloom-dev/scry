import { describe, expect, it } from 'vitest';

import { isPermissionKind, PERMISSION_KINDS } from './types';

describe('PermissionKind', () => {
  it('accepts every §4.2 kind and rejects others', () => {
    expect(PERMISSION_KINDS).toHaveLength(6);
    for (const k of PERMISSION_KINDS) expect(isPermissionKind(k)).toBe(true);
    expect(isPermissionKind('camera')).toBe(false);
    expect(isPermissionKind(undefined)).toBe(false);
  });
});
