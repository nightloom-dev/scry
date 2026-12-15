import { createHash } from 'node:crypto';
import {
  address, assertIsTransactionWithinSizeLimit, createKeyPairSignerFromPrivateKeyBytes, generateKeyPairSigner, getAddressDecoder, getBase64EncodedWireTransaction, getSignatureFromTransaction,
  type Address, type Instruction, type KeyPairSigner, type Transaction,
} from '@solana/kit';
import { within } from '../api/errors.js';
import type { Config } from '../config.js';
import { DRILL_CHAIN_TIMEOUT, type DrillChain } from './chain.js';
export type { DrillChain, DrillSetupResult } from './chain.js';
import type { DrillSetupResult } from './chain.js';
import {
  claimPositionFeeIx, closePositionIx, createPoolIx, customizablePoolPda, initialPoolMath, parsePool, parsePositionLiquidity, positionNftAccountPda, positionPda, removeAllLiquidityIx,
  removeLiquidityIx, WSOL, DAMM_V2_PROGRAM,
} from '../dex/damm-v2.js';
import { computeBudgetIxs } from '../guard/ix.js';
import { KEEPER_CONFIRM_WAIT_MS, KEEPER_POLL_MS, KEEPER_RPC_BUDGET_MS, loadKeeperSigner } from '../keeper/keeper.js';
import type { Rpc } from '../rpc/client.js';
import { bytesOf } from '../trade/market.js';
import { errName } from '../api/log.js';
import {
  ata, burn, closeAccount, compileV0, createAccountIx, createAtaIdempotent, initializeMint2, MINT_SPACE, mintTo, rentExempt, syncNative, TOKEN_PROGRAM,
  transferSol, type Blockhash,
} from '../trade/tx.js';

// Devnet half of the judge-mode Rug Drill: mint a training token, open a DAMM v2 pool, fund the judge,
// pull liquidity, clean up. The interface and its result type come from drill/chain.ts (the contract of the drill job).

/** What the chain part needs from a cluster; backed by LiteSVM in tests and by RPC in production. */
export type ChainPort = {
  // Every method takes the absolute deadline (epoch ms) of the operation it belongs to: its RPC call is cut at min(1.5 s, time left) and none starts after it.
  blockhash(deadlineMs?: number): Promise<Blockhash>;
  /** Submits a signed transaction and returns its signature; throws `DrillTxError` when the cluster refuses it (a send that merely timed out is not a refusal: it returns the signature). */
  send(tx: Transaction, deadlineMs?: number): Promise<string>;
  /** Resolves when the transaction is confirmed (waits at most until the absolute time `deadlineMs`); throws `DrillTxError` when it failed on chain or did not confirm in time. */
  confirm(signature: string, tx: Transaction, deadlineMs?: number): Promise<void>;
  account(a: Address, deadlineMs?: number): Promise<{ data: Uint8Array; owner: Address; lamports: bigint } | null>;
  balance(a: Address, deadlineMs?: number): Promise<bigint>;
  /** Genesis hash of the cluster behind the port. Absent (LiteSVM) = no devnet check. */
  genesis?(deadlineMs?: number): Promise<string>;
};

/** `definite`: the transaction certainly did not take effect (refused, or failed on chain), so a retry is safe. Anything else after a send is ambiguous. */
export class DrillTxError extends Error {
  constructor(message: string, readonly detail?: unknown, readonly definite = false, /** refused at send, never broadcast */ readonly refused = false) { super(message); }
}
/**
 * `setup` failed; it is never returned as a result. Contract for the caller (the server core reads these three fields
 * structurally and stores them for its 24 h cleanup):
 *  - `stage` 'balance': nothing was sent; `mint` and `pool` are null.
 *  - `stage` 'token': the second transaction was never sent, so there is no pool and no drip. The first transaction may have
 *    landed (an ambiguous send); `mint` and `pool` (the address the pool would have) are set.
 *  - `stage` 'pool': the second transaction was sent, so the pool and the drip may exist.
 * For 'token' and 'pool' `cleanup({ pool, mint })` closes whatever landed.
 */
export class DrillSetupError extends Error {
  constructor(message: string, readonly stage: 'balance' | 'token' | 'pool', readonly mint: string | null, readonly pool: string | null, readonly cause?: unknown) { super(message); }
  /** Why, for the log: our own text and the RPC error code. Never the raw error, which may quote the RPC URL. */
  get reason(): string | undefined {
    if (!(this.cause instanceof DrillTxError)) return undefined;
    const code = (this.cause.detail as { context?: { __code?: unknown } } | undefined)?.context?.__code;
    return typeof code === 'number' ? `${this.cause.message} (${code})` : this.cause.message;
  }
}

export const DRILL_SYMBOL = 'DRILL';
export const DRILL_DECIMALS = 6;
export const POOL_LAMPORTS = 5_000_000_000n; // 5 devnet SOL of starting liquidity
export const DRILL_SUPPLY = 1_000_000_000n * 10n ** BigInt(DRILL_DECIMALS); // 1e9 tokens; the whole supply goes into the pool
export const DRIP_LAMPORTS = 50_000_000n; // 0.05 SOL to the judge
export const POOL_FEE_NUMERATOR = 10_000_000n; // 1% base fee over 1e9
/** Above what `setup` spends outside the pool and the drip: rent of the mint, accounts, pool, vaults, position NFT (about 0.03 SOL) and fees. */
export const SETUP_OVERHEAD_LAMPORTS = 50_000_000n;
/** The whole of `setup` is bounded by this; the core cuts the call at 40 s. */
export const SETUP_BUDGET_MS = 35_000;
/** Pause before a refused setup transaction is built again. */
export const SETUP_RETRY_MS = 800;
// The core cuts calls at 40 s (setup), 15 s (pull), 60 s (cleanup), 5 s (reserve). Every RPC call made under a deadline is cut at
// min(1.5 s, time left) and none starts after it, so a call ends at its budget plus local work (milliseconds): setup ~35 s, pull ~12 s,
// cleanup ~50 s, reserve <= 1.5 s (the devnet check is inside the same budget; it is made once, then remembered).
export const PULL_BUDGET_MS = 12_000;
export const CLEANUP_BUDGET_MS = 50_000;
export const RESERVE_BUDGET_MS = 3_000;

const sha = (...p: (string | Uint8Array)[]) => { const h = createHash('sha256'); p.forEach((x) => h.update(x)); return h.digest(); };

type SignableTx = Parameters<KeyPairSigner['signTransactions']>[0][number];
async function signAll(tx: SignableTx, signers: KeyPairSigner[]): Promise<SignableTx> {
  const sigs = await Promise.all(signers.map((s) => s.signTransactions([tx])));
  return { ...tx, signatures: Object.assign({}, tx.signatures, ...sigs.map((d) => d[0])) } as SignableTx;
}

const tokenAmount = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset).getBigUint64(64, true);

export class DevnetDrillChain implements DrillChain {
  private devnet: 'unknown' | 'yes' | 'no' = 'unknown';
  constructor(private readonly signer: KeyPairSigner, private readonly port: ChainPort, private readonly log?: { error(o: object, m: string): void }) {}

  /**
   * The devnet check, lazy: the first call that would read or send asks the port for the genesis hash. A network failure fails that call
   * as an ordinary chain error and is tried again next time; a positive answer is remembered; a wrong hash (not devnet) is a permanent
   * refusal with zero sends. A port without `genesis` (LiteSVM) is not checked.
   */
  private async ready(deadline: number): Promise<void> {
    if (this.devnet === 'yes' || !this.port.genesis) return;
    if (this.devnet === 'no') throw new Error('drill chain refuses to run: the RPC is not devnet');
    const g = await this.port.genesis(deadline);
    if (g === DEVNET_GENESIS) { this.devnet = 'yes'; return; }
    this.devnet = 'no';
    this.log?.error({}, 'DRILL_AUTHORITY_KEYPAIR is set but the devnet RPC is not devnet: the drill chain is refused for good');
    throw new Error('drill chain refuses to run: the RPC is not devnet');
  }

  private io(deadline: number) {
    return { account: (a: Address) => this.port.account(a, deadline), balance: (a: Address) => this.port.balance(a, deadline) };
  }

  private get authority() { return this.signer.address; }

  /**
   * The position NFT mint must sign its own creation but is never used again. Its key comes from the authority's own Ed25519
   * signature (deterministic) over a fixed domain string and the DRILL mint: recoverable from the pool alone, also after a
   * restart (nothing is stored), but not computable by anyone without the authority key.
   */
  async nftSigner(mint: Address): Promise<KeyPairSigner> {
    const [sigs] = await this.signer.signMessages([{ content: new TextEncoder().encode(`scry-drill-position-nft-v1:${mint}`), signatures: {} }] as never);
    return createKeyPairSignerFromPrivateKeyBytes(sha(sigs![this.authority] as Uint8Array));
  }

  private async run(ixs: Instruction[], o: { extra?: KeyPairSigner[]; deadline: number; onSend?: () => void; ambiguousAfterSend?: boolean }): Promise<string> {
    if (Date.now() >= o.deadline) throw new DrillTxError('time budget exhausted', undefined, true);
    const unsigned = compileV0(this.authority, await this.port.blockhash(o.deadline), ixs);
    assertIsTransactionWithinSizeLimit(unsigned); // throws when the transaction exceeds 1232 bytes
    const tx = await signAll(unsigned, [this.signer, ...(o.extra ?? [])]);
    o.onSend?.();
    const signature = await this.port.send(tx, o.deadline);
    try {
      await this.port.confirm(signature, tx, o.deadline);
    } catch (e) {
      // Sent but not known to have failed: the transaction may still land. For a one-shot action (the liquidity pull) the caller must not
      // retry, so it gets the core's timeout error (drill/job.ts keeps the row and never repeats the pull).
      if (o.ambiguousAfterSend && !(e instanceof DrillTxError && e.definite)) throw Object.assign(new Error(`sent but not confirmed: ${(e as Error).message}`), { name: DRILL_CHAIN_TIMEOUT, signature });
      throw e;
    }
    return signature;
  }

  /**
   * `run` for the setup: a transaction refused before it was broadcast is built again, up to 3 tries. RPC nodes lag each other by a slot
   * or two, so the node that checks the second transaction may not know the mint made by the first one yet.
   */
  private async runSetup(ixs: Instruction[], o: { extra: KeyPairSigner[]; deadline: number; onSend?: () => void }): Promise<string> {
    for (let left = 2; ; left--) {
      try { return await this.run(ixs, o); } catch (e) {
        if (!left || !(e instanceof DrillTxError && e.refused) || Date.now() + SETUP_RETRY_MS >= o.deadline) throw e;
        await new Promise((r) => setTimeout(r, SETUP_RETRY_MS));
      }
    }
  }

  /**
   * Two transactions. 1: mint DRILL and mint the whole supply to the authority. 2: create the authority's wSOL account
   * (idempotently: drills share it and pulls close it), wrap the pool's SOL, create the pool (with the position NFT) and, in
   * the same transaction, the 0.05 SOL drip, so a judge is never funded for a pool that does not exist. Any failure after the
   * first send throws `DrillSetupError` (see its contract); `cleanup({ pool, mint })` picks up what landed.
   */
  async setup({ wallet, fund }: { wallet: string; fund: boolean }): Promise<DrillSetupResult> {
    const deadline = Date.now() + SETUP_BUDGET_MS;
    await this.ready(deadline);
    const need = POOL_LAMPORTS + SETUP_OVERHEAD_LAMPORTS + (fund ? DRIP_LAMPORTS : 0n);
    const have = await this.port.balance(this.authority, deadline);
    if (have < need) throw new DrillSetupError(`drill authority has ${have} lamports, setup needs ${need}`, 'balance', null, null);

    const mint = await generateKeyPairSigner();
    const pool = await drillPoolAddress(mint.address);
    let secondSent = false;
    try {
      const [tokenAta, wsolAta] = await Promise.all([ata(this.authority, mint.address, TOKEN_PROGRAM), ata(this.authority, WSOL, TOKEN_PROGRAM)]);
      const math = initialPoolMath(POOL_LAMPORTS, DRILL_SUPPLY);
      await this.runSetup([
        createAccountIx(this.authority, mint.address, rentExempt(MINT_SPACE), MINT_SPACE, TOKEN_PROGRAM),
        initializeMint2(mint.address, DRILL_DECIMALS, this.authority),
        createAtaIdempotent(this.authority, tokenAta, this.authority, mint.address, TOKEN_PROGRAM),
        mintTo(mint.address, tokenAta, this.authority, DRILL_SUPPLY),
      ], { extra: [mint], deadline });

      const nft = await this.nftSigner(mint.address);
      const { ix } = await createPoolIx({
        creator: this.authority, nftMint: nft.address, mintA: WSOL, mintB: mint.address, programA: TOKEN_PROGRAM, programB: TOKEN_PROGRAM,
        payerA: wsolAta, payerB: tokenAta, liquidity: math.liquidity, sqrtPrice: math.sqrtPrice, feeNumerator: POOL_FEE_NUMERATOR,
      });
      const sig = await this.runSetup([
        ...computeBudgetIxs(),
        createAtaIdempotent(this.authority, wsolAta, this.authority, WSOL, TOKEN_PROGRAM),
        transferSol(this.authority, wsolAta, POOL_LAMPORTS),
        syncNative(wsolAta),
        ix,
        ...(fund ? [transferSol(this.authority, address(wallet), DRIP_LAMPORTS)] : []),
      ], { extra: [nft], deadline, onSend: () => { secondSent = true; } });
      return { mint: mint.address, pool, symbol: DRILL_SYMBOL, authority: this.authority, fundedLamports: fund ? DRIP_LAMPORTS.toString() : '0', fundingTx: fund ? sig : null };
    } catch (e) {
      throw new DrillSetupError(secondSent ? 'drill pool transaction failed' : 'drill token transaction failed', secondSent ? 'pool' : 'token', mint.address, pool, e);
    }
  }

  /**
   * Refuses (throws, nothing sent) unless `pool` is the customizable pool of (wSOL, `mint`) and the mint is one this authority
   * made. Returns null when there is nothing on chain to work with. Then: the pool state, the authority's accounts on both
   * sides, the position (null when absent or not the authority's).
   */
  private async context(pool: Address, mint: Address, io: ReturnType<DevnetDrillChain['io']>) {
    if (pool !== (await drillPoolAddress(mint))) throw new Error('pool is not the drill pool of this mint');
    const mintAcc = await io.account(mint);
    if (!mintAcc) return null;
    // classic mint: u32 COption tag at 0, mint authority at 4
    if (mintAcc.owner !== TOKEN_PROGRAM || mintAcc.data.length < 36 || mintAcc.data[0] !== 1 || getAddressDecoder().decode(mintAcc.data.subarray(4, 36)) !== this.authority) {
      throw new Error('mint was not made by the drill authority');
    }
    const acc = await io.account(pool);
    let st: ReturnType<typeof parsePool> | null = null;
    if (acc) {
      if (acc.owner !== DAMM_V2_PROGRAM) throw new Error('pool is not a DAMM v2 pool');
      st = parsePool(acc.data);
      if (st.tokenAMint !== WSOL || st.tokenBMint !== mint) throw new Error('pool does not trade this mint against wSOL');
    }
    return { pool, mint, state: st, authority: this.authority };
  }

  private async position(c: { pool: Address; mint: Address; state: ReturnType<typeof parsePool> }, io: ReturnType<DevnetDrillChain['io']>) {
    const nftMint = (await this.nftSigner(c.mint)).address;
    const [posAddr, nftAddr] = [await positionPda(nftMint), await positionNftAccountPda(nftMint)]; // both derived before any read starts: a started read never waits unhandled
    const [pos, nft] = await Promise.all([io.account(posAddr), io.account(nftAddr)]);
    const addr = getAddressDecoder();
    const ours = !!pos && pos.owner === DAMM_V2_PROGRAM && addr.decode(pos.data.subarray(8, 40)) === c.pool && addr.decode(pos.data.subarray(40, 72)) === nftMint
      && !!nft && addr.decode(nft.data.subarray(32, 64)) === this.authority && tokenAmount(nft.data) === 1n;
    if (!ours) return null;
    return {
      pool: c.pool, state: c.state, nftMint, owner: this.authority, programA: TOKEN_PROGRAM, programB: TOKEN_PROGRAM,
      accountA: await ata(this.authority, c.state.tokenAMint, TOKEN_PROGRAM), accountB: await ata(this.authority, c.state.tokenBMint, TOKEN_PROGRAM),
      liquidity: parsePositionLiquidity(pos!.data),
    };
  }

  private ensureAccounts(c: { state: ReturnType<typeof parsePool>; accountA: Address; accountB: Address }): Instruction[] {
    return [
      createAtaIdempotent(this.authority, c.accountA, this.authority, c.state.tokenAMint, TOKEN_PROGRAM),
      createAtaIdempotent(this.authority, c.accountB, this.authority, c.state.tokenBMint, TOKEN_PROGRAM),
    ];
  }

  /**
   * Removes `pct` percent (a whole number, 1 to 100) of the position's liquidity; the wSOL account is closed, so the SOL side
   * lands on the authority as SOL. The wSOL account is shared by all drills: it is created idempotently in this transaction.
   */
  async pullLiquidity({ pool, pct }: { pool: string; pct: number }): Promise<string> {
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) throw new Error('pct must be a whole number from 1 to 100');
    const deadline = Date.now() + PULL_BUDGET_MS;
    await this.ready(deadline);
    const io = this.io(deadline);
    const p = address(pool);
    const acc = await io.account(p);
    if (!acc || acc.owner !== DAMM_V2_PROGRAM) throw new Error('pool not found');
    const st = parsePool(acc.data);
    if (st.tokenAMint !== WSOL) throw new Error('not a drill pool');
    const base = await this.context(p, st.tokenBMint, io);
    if (!base || !base.state) throw new Error('pool not found');
    const c = await this.position({ ...base, state: base.state }, io);
    if (!c) throw new Error('drill position not found');
    const delta = (c.liquidity * BigInt(pct)) / 100n;
    if (delta <= 0n) throw new Error('nothing to remove');
    return this.run([...computeBudgetIxs(), ...this.ensureAccounts(c), await removeLiquidityIx(c, delta), closeAccount(c.accountA, this.authority, this.authority)], { deadline, ambiguousAfterSend: true });
  }

  /**
   * Removes the rest, closes the position (rent comes back), burns what is left of DRILL and closes the authority's temporary
   * token accounts (wSOL is unwrapped). Pool, vaults and the mint stay on chain (the program has no pool close, a classic mint has no
   * close authority). Each step looks at what still exists, so a second call, or a call after a failed `setup`, is safe. Refuses
   * a pool or mint that is not this authority's drill (throws, nothing sent).
   */
  async cleanup({ pool, mint }: { pool: string; mint: string }): Promise<void> {
    const deadline = Date.now() + CLEANUP_BUDGET_MS;
    await this.ready(deadline);
    const io = this.io(deadline);
    const [p, m] = [address(pool), address(mint)];
    const base = await this.context(p, m, io);
    if (!base) return; // the mint never landed: nothing to clean
    const wsolAta = await ata(this.authority, WSOL, TOKEN_PROGRAM);
    const c = base.state ? await this.position({ ...base, state: base.state }, io) : null;
    if (c) {
      const ixs = [...computeBudgetIxs(), ...this.ensureAccounts(c)];
      if (c.liquidity > 0n) ixs.push(await removeAllLiquidityIx(c));
      ixs.push(await claimPositionFeeIx(c), await closePositionIx({ pool: p, nftMint: c.nftMint, owner: this.authority }));
      await this.run(ixs, { deadline });
    }
    const ixs: Instruction[] = [];
    const tokenAta = await ata(this.authority, m, TOKEN_PROGRAM);
    const token = await io.account(tokenAta);
    if (token) {
      const left = tokenAmount(token.data);
      if (left > 0n) ixs.push(burn(tokenAta, m, this.authority, left));
      ixs.push(closeAccount(tokenAta, this.authority, this.authority));
    }
    // shared by all drills: created again in the same transaction, so a close by another drill in between does not matter
    if (await io.account(wsolAta)) ixs.push(createAtaIdempotent(this.authority, wsolAta, this.authority, WSOL, TOKEN_PROGRAM), closeAccount(wsolAta, this.authority, this.authority));
    if (ixs.length) await this.run(ixs, { deadline });
  }

  async reserveLamports(): Promise<bigint> {
    const deadline = Date.now() + RESERVE_BUDGET_MS;
    await this.ready(deadline);
    return this.port.balance(this.authority, deadline);
  }
}

/** The pool address `setup` would create for `mint` (wSOL is token A). */
export const drillPoolAddress = (mint: Address) => customizablePoolPda(WSOL, mint);

// ---- Production port: the existing RPC client with the keeper's time limits.

const timeoutError = () => Object.assign(new Error('drill rpc timeout'), { name: 'TimeoutError' });
/** An RPC call cut at min(the keeper's 1.5 s, the time left to `deadlineMs`); with nothing left it is not sent at all. */
const timed = <T>(call: { send(): Promise<T> }, deadlineMs?: number): Promise<T> => {
  const ms = Math.min(KEEPER_RPC_BUDGET_MS, (deadlineMs ?? Infinity) - Date.now());
  return ms <= 0 ? Promise.reject(timeoutError()) : within(call.send(), ms, timeoutError);
};

export function rpcPort(rpc: Rpc, o: { confirmWaitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {}): ChainPort {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  return {
    blockhash: async (d) => (await timed(rpc.getLatestBlockhash({ commitment: 'confirmed' }), d)).value,
    genesis: (d) => timed(rpc.getGenesisHash(), d),
    async send(tx, d) {
      try {
        // preflight on: a refused drill transaction should fail here with its logs, not after a timeout
        await timed(rpc.sendTransaction(getBase64EncodedWireTransaction(tx) as never, { encoding: 'base64', preflightCommitment: 'confirmed' }), d);
      } catch (e) {
        // a timeout is not a refusal: the transaction may still land, so go on to the confirmation wait (same signature)
        if (errName(e) !== 'TimeoutError') throw new DrillTxError('transaction rejected', e, true, true);
      }
      return getSignatureFromTransaction(tx);
    },
    async confirm(signature, tx, deadlineMs) {
      const wire = getBase64EncodedWireTransaction(tx);
      const deadline = Math.min(Date.now() + (o.confirmWaitMs ?? KEEPER_CONFIRM_WAIT_MS), deadlineMs ?? Infinity);
      for (;;) {
        const v = (await timed(rpc.getSignatureStatuses([signature as never]), deadline).catch((e) => { if (Date.now() >= deadline - 5) throw new DrillTxError('transaction not confirmed in time'); throw e; })).value[0];
        if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) {
          if (v.err) throw new DrillTxError('transaction failed on chain', v.err, true);
          return;
        }
        if (Date.now() >= deadline) throw new DrillTxError('transaction not confirmed in time');
        await sleep(o.pollMs ?? KEEPER_POLL_MS);
        if (Date.now() >= deadline) throw new DrillTxError('transaction not confirmed in time'); // no rebroadcast past the deadline
        await timed(rpc.sendTransaction(wire as never, { encoding: 'base64', skipPreflight: true }), deadline).catch(() => {}); // same signature: a rebroadcast, never a second execution
      }
    },
    async account(a, d) {
      const v = (await timed(rpc.getAccountInfo(a, { encoding: 'base64' }), d)).value;
      return v ? { data: bytesOf(v.data as unknown as [string, string]), owner: v.owner as Address, lamports: BigInt(v.lamports) } : null;
    },
    balance: async (a, d) => BigInt((await timed(rpc.getBalance(a, { commitment: 'confirmed' }), d)).value),
  };
}

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

/**
 * The drill chain on devnet only. The authority key is read from the FILE PATH in `DRILL_AUTHORITY_KEYPAIR` by the keeper's
 * loader (never logged); an unreadable file is a hard error here. The devnet check is NOT made here (an unreachable RPC must not stop
 * the worker): the chain makes it lazily before its first call and refuses for good on a non-devnet genesis hash.
 */
export async function devnetDrillChain(cfg: Pick<Config, 'DRILL_AUTHORITY_KEYPAIR'>, rpc: Rpc, log?: { error(o: object, m: string): void }): Promise<DevnetDrillChain> {
  if (!cfg.DRILL_AUTHORITY_KEYPAIR) throw new Error('DRILL_AUTHORITY_KEYPAIR is not set');
  const signer = await loadKeeperSigner(cfg.DRILL_AUTHORITY_KEYPAIR).catch(() => { throw new Error('DRILL_AUTHORITY_KEYPAIR key file unreadable'); });
  return new DevnetDrillChain(signer!, rpcPort(rpc), log);
}
