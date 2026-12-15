import { SGT_MINTS_KEY } from '../../../lib/api/client';
import type { TokenStore } from '../../../lib/api/storage';

/** react-query key for "has SGT"; reset on wallet sign-in/sign-out. */
export const SGT_QUERY_KEY = ['sgt'];

/** SGT badge (profile): whether a confirmed SGT exists. Voting does not need an SGT (ADR-0019): without it the vote is recorded with weighted:false. */
export async function hasSgt(store: TokenStore): Promise<boolean> {
  try {
    const v: unknown = JSON.parse((await store.get(SGT_MINTS_KEY)) ?? '[]');
    return Array.isArray(v) && v.length > 0;
  } catch {
    return false;
  }
}
