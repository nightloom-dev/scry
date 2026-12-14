// Shared fixtures of the trade route tests: fake accounts, a DAMM v2 pool dump, JWT and CoinGecko stubs, a transaction decoder.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  getAddressDecoder, getAddressEncoder, getBase64Decoder, getBase64Encoder, getCompiledTransactionMessageDecoder, getTransactionDecoder, type Address,
} from '@solana/kit';
import { SignJWT } from 'jose';
import type { AuthDeps } from '../auth/index.js';
import { CgClient, CreditGovernor, type CgFetch } from '../cg/client.js';
import { WSOL } from '../dex/damm-v2.js';

export const rnd = () => getAddressDecoder().decode(randomBytes(32));
export const b64 = (u: Uint8Array) => getBase64Decoder().decode(u);
export const bytes = (s: string) => new Uint8Array(getBase64Encoder().encode(s));

// spot is 15.2 token atoms per lamport (token A = quote)
export const SQRT = BigInt(Math.round(Math.sqrt(15.2) * 2 ** 32)) << 32n;
export const LIQ = 273416594894048749404521500212297n; // order of magnitude of a real pool

/** A DAMM v2 pool account: `quote` is token A and `mint` token B unless `baseIsA` swaps the sides. */
export function poolDataOf(o: { mint: Address; quote?: Address; vaultA: Address; vaultB: Address; baseIsA?: boolean; liquidity?: bigint; sqrtMax?: bigint }): Uint8Array {
  const d = new Uint8Array(1112);
  d.set([241, 154, 109, 4, 17, 177, 109, 188]);
  const put = (at: number, v: bigint, n: number) => { for (let i = 0; i < n; i++) d[at + i] = Number((v >> BigInt(8 * i)) & 0xffn); };
  put(8, 100_000n, 8);
  const enc = (at: number, a: Address) => d.set(getAddressEncoder().encode(a), at);
  const [a, b] = o.baseIsA ? [o.mint, o.quote ?? WSOL] : [o.quote ?? WSOL, o.mint];
  enc(168, a); enc(200, b); enc(232, o.vaultA); enc(264, o.vaultB);
  put(360, o.liquidity ?? LIQ, 16); put(424, 1n << 40n, 16); put(440, o.sqrtMax ?? 1n << 100n, 16); put(456, SQRT, 16);
  return d;
}
export const tokenAcc = (amount: bigint) => { const d = new Uint8Array(165); new DataView(d.buffer).setBigUint64(64, amount, true); return d; };
export const mintAcc = () => { const d = new Uint8Array(82); d[44] = 9; return d; };
export const acc = (data: Uint8Array, owner: Address) => ({ data: [b64(data), 'base64'], owner, lamports: 1n, executable: false });
export const BLOCKHASH = rnd();

export function decode(b64tx: string) {
  const tx = getTransactionDecoder().decode(bytes(b64tx));
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (msg.version === 1) throw new Error('v0 expected');
  const keys = msg.staticAccounts;
  return {
    version: msg.version, payer: keys[0]!, signatures: Object.values(tx.signatures),
    ixs: msg.instructions.map((i) => ({ program: keys[i.programAddressIndex]!, accounts: (i.accountIndices ?? []).map((x) => keys[x]!), data: i.data ?? new Uint8Array() })),
  };
}

const jwtKey = generateKeyPairSync('ed25519').privateKey;
export const jwtFor = (w: string) => new SignJWT({}).setProtectedHeader({ alg: 'EdDSA' }).setSubject(w).setIssuedAt().setExpirationTime('10m').sign(jwtKey);
// redis: the deleted-wallet lookup of the jwt guard and the quote limiter's transaction (every counter answers 1: no limit is reached)
const fakeMulti = () => { const m = { incr: () => m, expire: () => m, exec: async () => [[null, 1], [null, 1]] }; return m; };
export const authDeps = { installExists: async () => true, jwtKey, redis: { get: async () => null, multi: fakeMulti } } as unknown as AuthDeps;
export const cgWith = (prices: Record<string, string>) => {
  const fetch: CgFetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ data: { attributes: { token_prices: prices } } }) });
  return new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch, sleep: async () => {} });
};
/** A CoinGecko client whose HTTP call never answers. */
export const hangingCg = () => new CgClient({ apiKey: 'k', cache: { get: async () => null, set: async () => {} }, governor: new CreditGovernor(1000), fetch: () => new Promise(() => {}), sleep: async () => {} });
