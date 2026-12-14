import { SGT_MINTS_KEY } from '../../../lib/api/client';
import type { TokenStore } from '../../../lib/api/storage';

/** Ключ react-query «есть SGT»; сбрасывается при входе/выходе кошелька. */
export const SGT_QUERY_KEY = ['sgt'];

/** Плашка SGT (профиль): есть ли подтверждённый SGT. Голосу SGT не нужен (ADR-0019): без него голос записан, но weighted:false. */
export async function hasSgt(store: TokenStore): Promise<boolean> {
  try {
    const v: unknown = JSON.parse((await store.get(SGT_MINTS_KEY)) ?? '[]');
    return Array.isArray(v) && v.length > 0;
  } catch {
    return false;
  }
}
