// Fake Solana network for keeper and worker tests: IDL-encoded Guard/Config accounts, a DAMM v2 pool, a scripted RPC.
import { randomBytes } from 'node:crypto';
import { address, getAddressDecoder, getAddressEncoder, getBase64Decoder, getBase64Encoder, getCompiledTransactionMessageDecoder, getSignatureFromTransaction, getTransactionDecoder, type Address } from '@solana/kit';

import { DAMM_V2_PROGRAM, WSOL } from '../dex/damm-v2.js';
import { guardProgramId, loadIdl } from '../guard/ix.js';
import type { Rpc } from '../rpc/client.js';

import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../trade/tx.js';

export const rnd = () => getAddressDecoder().decode(randomBytes(32));
export const idl = loadIdl();
export const PROGRAM = guardProgramId(idl);
export const OWNER = rnd(), MINT = rnd(), POOL = rnd(), VAULT_A = rnd(), VAULT_B = rnd(), TOKEN_ACC = rnd(), TREASURY = rnd(), USDC = rnd();
export const b64 = (u: Uint8Array) => getBase64Decoder().decode(u);
export const enc = getAddressEncoder();

export class W {
  b: number[] = [];
  int(x: bigint | number, n: number) { let v = BigInt(x); for (let i = 0; i < n; i++) { this.b.push(Number(v & 0xffn)); v >>= 8n; } return this; }
  key(k: string) { this.b.push(...enc.encode(address(k))); return this; }
  raw(r: number[]) { this.b.push(...r); return this; }
}
export const SQRT = BigInt(Math.round(Math.sqrt(15.2) * 2 ** 32)) << 32n;
export const LIQ = 273416594894048749404521500212297n;
export function poolData(liq: bigint = LIQ): Uint8Array {
  const d = new Uint8Array(1112);
  d.set([241, 154, 109, 4, 17, 177, 109, 188]);
  const put = (o: number, v: bigint, n: number) => { for (let i = 0; i < n; i++) d[o + i] = Number((v >> BigInt(8 * i)) & 0xffn); };
  put(8, 100_000n, 8);
  const e = (o: number, a: Address) => d.set(enc.encode(a), o);
  e(168, WSOL); e(200, MINT); e(232, VAULT_A); e(264, VAULT_B);
  put(360, liq, 16); put(424, 1n << 40n, 16); put(440, 1n << 100n, 16); put(456, SQRT, 16);
  return d;
}
export const guardBytes = (g: { stageB: boolean; quote?: string; dex?: number; baseIsA?: boolean }) => new W()
  .raw(idl.accounts!.find((a) => a.name === 'Guard')!.discriminator).int(1, 1).int(255, 1).key(OWNER).key(MINT).key(TOKEN_ACC).key(POOL)
  .int(g.dex ?? 2, 1).key(g.quote ?? WSOL).int(g.baseIsA ? 1 : 0, 1).int(123n, 16).int(g.stageB ? 1 : 0, 1).int(3000, 2).int(1n, 8).int(500n, 8).int(1n, 8).int(1n, 8).b;
export const configBytes = (fee: number) => new W()
  .raw(idl.accounts!.find((a) => a.name === 'Config')!.discriminator).key(rnd()).key(rnd()).key(rnd()).int(0, 1).key(rnd()).key(rnd()).int(fee, 2).key(TREASURY).int(255, 1).b;
export const eventBytes = (stage: number, inn: bigint, out: bigint) => new W().raw(idl.events!.find((e) => e.name === 'GuardExecuted')!.discriminator)
  .key(OWNER).key(MINT).int(stage, 1).int(inn, 8).int(out, 8).int(0, 8).int(1, 8).b;
export const acc = (data: Uint8Array | number[], owner: Address) => ({ data: [b64(new Uint8Array(data)), 'base64'], owner, lamports: 1n, executable: false });
export const tokenAcc = (amount: bigint, delegated: bigint) => { const d = new Uint8Array(165); const v = new DataView(d.buffer); v.setBigUint64(64, amount, true); v.setBigUint64(121, delegated, true); return d; };
export const mintAcc = () => { const d = new Uint8Array(82); d[44] = 9; return d; };
export const AMOUNT = 1_000_000_000n;
export const OUT = 60_000_000n;

export type Fake = ReturnType<typeof fakeRpc>;
// DAMM v2 reports a floor miss as its own error, not the Guard's SlippageExceeded
export const ERR_6002 = { InstructionError: [2, { Custom: 6002 }] };
export function fakeRpc(o: { stageB?: boolean; simA?: 'ok' | 'fail'; simB?: 'ok' | 'fail'; hangSim?: boolean; blockHeight?: bigint; liq?: bigint; lamports?: bigint; noEvent?: boolean; failOnchain?: { stage: number; err: unknown }; raiseFloor?: boolean; processedFirst?: boolean } = {}) {
  // a signature is confirmed only if it was actually sent and its index in `sent` is >= confirmFrom
  const st = {
    sent: [] as { sig: string; stage: number }[], sims: [] as { stage: number; minOutB: bigint }[], confirmFrom: 0, blockHeight: o.blockHeight ?? 1n,
    polls: 0, blockTime: undefined as bigint | undefined, balances: undefined as unknown, preBalances: undefined as unknown, stageB: o.stageB ?? false, noEvent: o.noEvent ?? false, get sends() { return st.sent.map((s) => s.sig); },
  };
  const wrap = <T,>(v: T) => ({ send: async () => v });
  const lookup = (a: string) => {
    if (a === POOL) return acc(poolData(o.liq), DAMM_V2_PROGRAM);
    if (a === MINT) return acc(mintAcc(), TOKEN_2022_PROGRAM);
    if (a === USDC) return acc(mintAcc(), TOKEN_PROGRAM);
    if (a === WSOL) return acc(mintAcc(), TOKEN_PROGRAM);
    if (a === TOKEN_ACC) return acc(tokenAcc(AMOUNT, AMOUNT), TOKEN_2022_PROGRAM);
    return null;
  };
  const decodeWire = (wire: string) => {
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire)));
    const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes) as { instructions: { data?: Uint8Array }[] };
    return { tx, data: msg.instructions.at(-1)!.data! };
  };
  const rpc = {
    getMultipleAccounts: (addrs: string[]) => wrap({ value: addrs.map((a, i) => {
      if (addrs.length === 5) { // keeper read: guard, config, pool, mint, keeper
        if (i === 0) return acc(guardBytes({ stageB: st.stageB }), PROGRAM);
        if (i === 1) return acc(configBytes(0), PROGRAM);
        if (i === 4) return { ...acc([], TOKEN_PROGRAM), lamports: o.lamports ?? 1_000_000_000n };
      }
      return lookup(a);
    }) }),
    getAccountInfo: (a: string) => wrap({ value: lookup(a) }),
    getLatestBlockhash: () => wrap({ value: { blockhash: rnd(), lastValidBlockHeight: 100n } }),
    getBlockHeight: () => wrap(st.blockHeight),
    simulateTransaction: (wire: string) => ({ send: async () => {
      if (o.hangSim) return new Promise(() => {});
      const { data } = decodeWire(wire);
      const stage = data[8]!;
      st.sims.push({ stage, minOutB: new DataView(data.buffer, data.byteOffset).getBigUint64(9, true) });
      // raiseFloor: the floor goes up after the first send, so A no longer passes
      const ok = stage === 0 ? o.simA !== 'fail' && !(o.raiseFloor && st.sent.length > 0) : o.simB !== 'fail';
      return { value: { err: ok ? null : { InstructionError: [2, { Custom: stage === 0 ? 6002 : 6013 }] } } };
    } }),
    sendTransaction: (wire: string) => ({ send: async () => {
      const { tx, data } = decodeWire(wire);
      const sig = getSignatureFromTransaction(tx as never);
      if (!st.sent.some((s) => s.sig === sig)) st.sent.push({ sig, stage: data[8]! });
      return sig;
    } }),
    getSignatureStatuses: (sigs: string[]) => ({ send: async () => {
      const i = st.sent.findIndex((s) => s.sig === sigs[0]);
      if (i < 0 || i < st.confirmFrom) return { value: [null] };
      if (o.processedFirst && st.polls++ === 0) return { value: [{ confirmationStatus: 'processed', err: ERR_6002, slot: 1n }] };
      const failed = o.failOnchain && st.sent[i]!.stage === o.failOnchain.stage;
      return { value: [{ confirmationStatus: 'confirmed', err: failed ? o.failOnchain!.err : null, slot: 1n }] };
    } }),
    getTransaction: (sig: string) => wrap({ blockTime: st.blockTime, meta: { preTokenBalances: st.preBalances, postTokenBalances: st.balances, logMessages: st.noEvent ? [] : ['Program data: ' + Buffer.from(eventBytes(st.sent.find((s) => s.sig === sig)?.stage ?? 0, AMOUNT, OUT)).toString('base64')] } }),
  };
  return Object.assign(st, { rpc: rpc as unknown as Rpc });
}

