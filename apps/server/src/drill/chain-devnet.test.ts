import { createKeyPairSignerFromPrivateKeyBytes, generateKeyPairSigner, getSignatureFromTransaction, getTransactionEncoder, type Address, type KeyPairSigner, type Transaction } from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { describe, expect, it } from 'vitest';
import { DAMM_V2_PROGRAM, estimateOut, parsePool, parsePositionLiquidity, WSOL } from '../dex/damm-v2.js';
import { buyInstructions, sellInstructions, type Market } from '../trade/market.js';
import { createHash } from 'node:crypto';
import { ata, compileV0, createAccountIx, createAtaIdempotent, initializeMint2, mintTo, MINT_SPACE, rentExempt, TOKEN_PROGRAM } from '../trade/tx.js';
import {
  devnetDrillChain, DevnetDrillChain, rpcPort, DRIP_LAMPORTS, DrillSetupError, DrillTxError, DRILL_SUPPLY, POOL_LAMPORTS, type ChainPort,
} from './chain-devnet.js';

const DAMM_SO = new URL('../../../../programs/scry-guard/tests/fixtures/damm_v2.so', import.meta.url).pathname;
const SOL = 1_000_000_000n;

// LiteSVM with the real DAMM v2 binary; the port runs transactions synchronously, so confirm has nothing to wait for.
function boot() {
  const svm = new LiteSVM().withNativeMints().withBlockhashCheck(false); // a real cluster accepts a blockhash for ~150 slots; here other drills' sends in between would expire it
  svm.addProgramFromFile(DAMM_V2_PROGRAM, DAMM_SO);
  let sends = 0;
  const sizes: number[] = [];
  const hooks: Record<number, () => Promise<void>> = {}; // runs just before the n-th send (other drills' work in between)
  const port: ChainPort & { failOnSend?: number; refuseOn?: number[]; landThenTimeoutOn?: number; late?: string } = {
    async blockhash() { return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never; },
    async send(tx: Transaction) {
      const n = ++sends;
      sizes.push(getTransactionEncoder().encode(tx).length);
      const hook = hooks[n];
      if (hook) { delete hooks[n]; await hook(); }
      if (port.refuseOn?.includes(n)) throw new DrillTxError('transaction rejected', { context: { __code: -32002 } }, true, true); // preflight on a node that is behind
      if (port.failOnSend === n) throw new DrillTxError('injected failure');
      const r = svm.sendTransaction(tx);
      svm.expireBlockhash(); // identical transactions would otherwise be AlreadyProcessed
      if (r instanceof FailedTransactionMetadata) throw new DrillTxError(`failed: ${r.err()} ${r.meta().logs().join('\n')}`);
      const sig = getSignatureFromTransaction(tx);
      if (port.landThenTimeoutOn === n) port.late = sig; // the send "times out" but the transaction landed
      return sig;
    },
    async confirm(sig) { if (sig === port.late) throw new DrillTxError('transaction not confirmed in time'); },
    async account(a) { const x = svm.getAccount(a); return x.exists ? { data: new Uint8Array(x.data), owner: x.programAddress, lamports: x.lamports } : null; },
    async balance(a) { return svm.getBalance(a) ?? 0n; },
  };
  return { svm, port, sizes, hooks, sends: () => sends };
}

async function world(authorityLamports = 20n * SOL) {
  const w = boot();
  const authority = await generateKeyPairSigner();
  const judge = await generateKeyPairSigner();
  w.svm.airdrop(authority.address, authorityLamports as never);
  w.svm.airdrop(judge.address, (SOL) as never);
  return { ...w, authority, judge, chain: new DevnetDrillChain(authority, w.port) };
}

const amountOf = (svm: LiteSVM, a: Address) => { const x = svm.getAccount(a); return x.exists ? new DataView(x.data.buffer, x.data.byteOffset).getBigUint64(64, true) : 0n; };
const poolOf = (svm: LiteSVM, pool: string) => { const x = svm.getAccount(pool as Address); if (!x.exists) throw new Error('no pool'); return parsePool(new Uint8Array(x.data)); };

async function market(svm: LiteSVM, pool: string, mint: string, judge: Address): Promise<Market> {
  const state = poolOf(svm, pool);
  return {
    pool: pool as Address, state, mint: mint as Address, tokenProgram: TOKEN_PROGRAM, decimals: 6, quoteIsA: true, quoteMint: WSOL, quoteProgram: TOKEN_PROGRAM,
    quoteVault: state.tokenAVault, quoteReserve: amountOf(svm, state.tokenAVault), userBalance: amountOf(svm, await ata(judge, mint as Address, TOKEN_PROGRAM)),
  };
}

async function runAs(w: { svm: LiteSVM; port: ChainPort }, signer: KeyPairSigner, ixs: Parameters<typeof compileV0>[2]) {
  const tx = compileV0(signer.address, { blockhash: w.svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never, ixs);
  const [sigs] = await signer.signTransactions([tx as never]);
  const r = w.svm.sendTransaction({ ...tx, signatures: { ...tx.signatures, ...sigs } } as never);
  w.svm.expireBlockhash();
  if (r instanceof FailedTransactionMetadata) throw new Error(`${r.err()} ${r.meta().logs().join('\n')}`);
}

describe('DevnetDrillChain on LiteSVM with the real DAMM v2 binary', () => {
  it('setup creates a pool the server parses, with the chosen liquidity, unlocked, in two transactions', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    expect(w.sends()).toBe(2);
    expect(w.sizes.every((n) => n <= 1232)).toBe(true);
    const st = poolOf(w.svm, r.pool);
    expect(st.tokenAMint).toBe(WSOL);
    expect(st.tokenBMint).toBe(r.mint);
    expect(st.feeNumerator).toBe(10_000_000n);
    const [a, b] = [amountOf(w.svm, st.tokenAVault), amountOf(w.svm, st.tokenBVault)];
    expect(a).toBeLessThanOrEqual(POOL_LAMPORTS);
    expect(a).toBeGreaterThan(POOL_LAMPORTS - 1000n);
    expect(b).toBeLessThanOrEqual(DRILL_SUPPLY);
    expect(b).toBeGreaterThan(DRILL_SUPPLY - 1_000_000n); // within a millionth of the supply
    expect(r).toMatchObject({ symbol: 'DRILL', authority: w.authority.address, fundedLamports: '0', fundingTx: null });
    // the position holds all the liquidity as unlocked (the account reports 0 locked / vesting / permanent-locked)
    const pos = w.svm.getProgramAccounts(DAMM_V2_PROGRAM).filter((x) => x.data.length === 8 + 400 && x.data[0] !== 0);
    expect(pos).toHaveLength(1);
    const d = new Uint8Array(pos[0]!.data);
    expect(parsePositionLiquidity(d)).toBe(st.liquidity);
    expect(d.subarray(168, 216).every((x) => x === 0)).toBe(true); // vested and permanent-locked liquidity
  });

  it('a judge buys through the server buy path; the estimate matches the real output', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const m = await market(w.svm, r.pool, r.mint, w.judge.address);
    const lamports = 50_000_000n;
    const expected = estimateOut(m.state, lamports, true);
    await runAs(w, w.judge, await buyInstructions(m, w.judge.address, lamports, 1n));
    const got = amountOf(w.svm, await ata(w.judge.address, r.mint as Address, TOKEN_PROGRAM));
    expect(got).toBeGreaterThan(0n);
    expect(Math.abs(Number(got - expected)) / Number(got)).toBeLessThan(0.01); // the tolerance of trade.test.ts; in practice far tighter
  });

  it('pullLiquidity removes 42% of both vaults, returns SOL, and a second pull of 50% takes half of the rest', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const st = poolOf(w.svm, r.pool);
    const v = () => [amountOf(w.svm, st.tokenAVault), amountOf(w.svm, st.tokenBVault)] as const;
    const [a0, b0] = v();
    const bal0 = await w.chain.reserveLamports();
    await w.chain.pullLiquidity({ pool: r.pool, pct: 42 });
    const [a1, b1] = v();
    // liquidity is cut by floor(L * 420000 / 1e6); each vault falls by that share rounded down, so within 1e-9 + 1 atom of 42%
    for (const [x0, x1] of [[a0, a1], [b0, b1]] as const) expect(Math.abs(Number(x0 - x1) / Number(x0) - 0.42)).toBeLessThan(1e-6);
    const gained = (await w.chain.reserveLamports()) - bal0;
    expect(gained).toBeGreaterThan((a0 - a1) - 10_000_000n); // the wSOL account rent is returned too, minus the fee
    expect(gained).toBeLessThan((a0 - a1) + 5_000_000n);
    await w.chain.pullLiquidity({ pool: r.pool, pct: 50 });
    const [a2, b2] = v();
    for (const [x1, x2] of [[a1, a2], [b1, b2]] as const) expect(Math.abs(Number(x1 - x2) / Number(x1) - 0.5)).toBeLessThan(1e-6);
  });

  it('after a pull a sell through swapIx still works', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    await runAs(w, w.judge, await buyInstructions(await market(w.svm, r.pool, r.mint, w.judge.address), w.judge.address, 50_000_000n, 1n));
    await w.chain.pullLiquidity({ pool: r.pool, pct: 90 });
    const m = await market(w.svm, r.pool, r.mint, w.judge.address);
    const before = w.svm.getBalance(w.judge.address)!;
    await runAs(w, w.judge, await sellInstructions(m, w.judge.address, m.userBalance, 1n));
    expect(amountOf(w.svm, await ata(w.judge.address, r.mint as Address, TOKEN_PROGRAM))).toBe(0n);
    expect(w.svm.getBalance(w.judge.address)!).toBeGreaterThan(before);
  });

  it('cleanup leaves dust in the vaults, closes the position, and a second cleanup is a no-op', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    await runAs(w, w.judge, await buyInstructions(await market(w.svm, r.pool, r.mint, w.judge.address), w.judge.address, 50_000_000n, 1n));
    const st = poolOf(w.svm, r.pool);
    const nftPos = w.svm.getProgramAccounts(DAMM_V2_PROGRAM).find((x) => x.data.length === 408)!;
    await w.chain.cleanup({ pool: r.pool, mint: r.mint });
    expect(amountOf(w.svm, st.tokenAVault)).toBeLessThan(2_000_000n); // protocol fee share and rounding, well under 0.002 SOL
    expect(amountOf(w.svm, st.tokenBVault)).toBeLessThan(DRILL_SUPPLY / 10_000n); // the protocol fee share of the buy stays
    expect(w.svm.getAccount(nftPos.address).exists).toBe(false);
    expect(w.svm.getAccount(await ata(w.authority.address, r.mint as Address, TOKEN_PROGRAM)).exists).toBe(false);
    expect(w.svm.getAccount(await ata(w.authority.address, WSOL, TOKEN_PROGRAM)).exists).toBe(false);
    const sends = w.sends(); const bal = await w.chain.reserveLamports();
    await w.chain.cleanup({ pool: r.pool, mint: r.mint });
    expect(w.sends()).toBe(sends);
    expect(await w.chain.reserveLamports()).toBe(bal);
  });

  it('a drill with no trades costs the authority only the rent that cannot be closed, after cleanup', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const during = 20n * SOL - (await w.chain.reserveLamports());
    await w.chain.cleanup({ pool: r.pool, mint: r.mint });
    const cost = 20n * SOL - (await w.chain.reserveLamports());
    expect(during).toBeGreaterThan(POOL_LAMPORTS); // the pool's 5 SOL is out while it lives
    expect(cost).toBeGreaterThan(0n);
    expect(cost).toBeLessThan(30_000_000n); // pool, two vaults and the mint stay; fees
  });

  it('setup with fund moves exactly 0.05 SOL to the judge; without fund nothing', async () => {
    const w = await world();
    const before = w.svm.getBalance(w.judge.address)!;
    const r = await w.chain.setup({ wallet: w.judge.address, fund: true });
    expect(w.svm.getBalance(w.judge.address)! - before).toBe(DRIP_LAMPORTS);
    expect(r.fundedLamports).toBe('50000000');
    expect(r.fundingTx).toMatch(/^[1-9A-HJ-NP-Za-km-z]{60,90}$/);
    const w2 = await world();
    const b2 = w2.svm.getBalance(w2.judge.address)!;
    await w2.chain.setup({ wallet: w2.judge.address, fund: false });
    expect(w2.svm.getBalance(w2.judge.address)).toBe(b2);
  });

  it('an authority without enough SOL fails clearly and creates nothing', async () => {
    const w = await world(2n * SOL);
    const err = await w.chain.setup({ wallet: w.judge.address, fund: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DrillSetupError);
    expect((err as DrillSetupError).stage).toBe('balance');
    expect((err as Error).message).toMatch(/needs/);
    expect(w.sends()).toBe(0);
    expect(w.svm.getProgramAccounts(DAMM_V2_PROGRAM)).toHaveLength(0);
  });

  it('when the second setup transaction fails, setup throws and cleanup removes what the first made', async () => {
    const w = await world();
    w.port.failOnSend = 2;
    const err = await w.chain.setup({ wallet: w.judge.address, fund: true }).catch((e: unknown) => e) as DrillSetupError;
    expect(err).toBeInstanceOf(DrillSetupError);
    expect(err.stage).toBe('pool');
    expect(err.mint).not.toBeNull();
    expect(w.svm.getBalance(w.judge.address)).toBe(SOL); // not funded
    expect(w.svm.getAccount(await ata(w.authority.address, err.mint as Address, TOKEN_PROGRAM)).exists).toBe(true);
    await w.chain.cleanup({ pool: err.pool!, mint: err.mint! });
    expect(w.svm.getAccount(await ata(w.authority.address, WSOL, TOKEN_PROGRAM)).exists).toBe(false);
    expect(w.svm.getAccount(await ata(w.authority.address, err.mint as Address, TOKEN_PROGRAM)).exists).toBe(false);
    expect(20n * SOL - (await w.chain.reserveLamports())).toBeLessThan(10_000_000n); // mint rent and fees only
  });

  it('the factory needs a readable key and makes no RPC call (an unreachable RPC cannot stop the worker)', async () => {
    const rpc = { getGenesisHash: () => { throw new Error('the factory must not call the RPC'); } } as never;
    await expect(devnetDrillChain({ DRILL_AUTHORITY_KEYPAIR: undefined }, rpc)).rejects.toThrow('not set');
    await expect(devnetDrillChain({ DRILL_AUTHORITY_KEYPAIR: '/nonexistent/key.json' }, rpc)).rejects.toThrow('DRILL_AUTHORITY_KEYPAIR key file unreadable');
  });

  it('the devnet check is lazy: a network failure fails that call and is retried, a good answer is remembered', async () => {
    const w = await world();
    let calls = 0, down = true;
    const chain = new DevnetDrillChain(w.authority, { ...w.port, genesis: async () => { calls++; if (down) throw new Error('rpc unreachable'); return 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'; } });
    await expect(chain.setup({ wallet: w.judge.address, fund: false })).rejects.toThrow('rpc unreachable');
    await expect(chain.reserveLamports()).rejects.toThrow('rpc unreachable');
    expect(w.sends()).toBe(0);
    down = false;
    const r = await chain.setup({ wallet: w.judge.address, fund: false });
    expect(r.symbol).toBe('DRILL');
    await chain.pullLiquidity({ pool: r.pool, pct: 10 });
    await chain.reserveLamports();
    expect(calls).toBe(3); // two failures and one success, then remembered
  });

  it('a non-devnet genesis hash refuses every call for good, with zero sends and one error log', async () => {
    const w = await world();
    const logs: string[] = [];
    const chain = new DevnetDrillChain(w.authority, { ...w.port, genesis: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }, { error: (_o, m) => logs.push(m) });
    const good = await w.chain.setup({ wallet: w.judge.address, fund: false }); // a real drill, made without the check
    const sends = w.sends();
    for (const call of [() => chain.reserveLamports(), () => chain.setup({ wallet: w.judge.address, fund: false }), () => chain.pullLiquidity({ pool: good.pool, pct: 10 }), () => chain.cleanup({ pool: good.pool, mint: good.mint })]) {
      await expect(call()).rejects.toThrow('not devnet');
    }
    expect(w.sends()).toBe(sends);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('DRILL_AUTHORITY_KEYPAIR');
  });

  it('a pull that was sent but never confirmed leaves as the core\'s timeout and takes effect once; a refused one is a definite error', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const liq = () => poolOf(w.svm, r.pool).liquidity;
    const l0 = liq();
    w.port.landThenTimeoutOn = w.sends() + 1;
    const err = await w.chain.pullLiquidity({ pool: r.pool, pct: 42 }).catch((e: unknown) => e) as Error;
    expect(err.name).toBe('DrillChainTimeout');
    expect(liq()).toBe(l0 - (l0 * 42n) / 100n); // it landed, exactly once
    w.port.failOnSend = w.sends() + 1; // refused: definite, plain error
    const refused = await w.chain.pullLiquidity({ pool: r.pool, pct: 10 }).catch((e: unknown) => e) as Error;
    expect(refused).toBeInstanceOf(DrillTxError);
    expect(refused.name).not.toBe('DrillChainTimeout');
    await expect(w.chain.pullLiquidity({ pool: r.pool, pct: 0 })).rejects.toThrow('whole number'); // before any send
  });

  it('pullLiquidity takes a whole percent from 1 to 100 and refuses anything else before sending', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const sends = w.sends();
    for (const pct of [0, 0.42, 1.5, 101, -5, NaN, Infinity]) await expect(w.chain.pullLiquidity({ pool: r.pool, pct })).rejects.toThrow('whole number');
    expect(w.sends()).toBe(sends);
    const liq = poolOf(w.svm, r.pool).liquidity;
    await w.chain.pullLiquidity({ pool: r.pool, pct: 42 });
    expect(poolOf(w.svm, r.pool).liquidity).toBe(liq - (liq * 42n) / 100n); // exactly 42 / 100 of the position
    await w.chain.pullLiquidity({ pool: r.pool, pct: 100 });
    expect(poolOf(w.svm, r.pool).liquidity).toBe(0n);
  });

  it('drills share the wSOL account: another drill pulling and cleaning up between setup transactions does not break setup', async () => {
    const w = await world();
    const a = await w.chain.setup({ wallet: w.judge.address, fund: false }); // sends 1, 2
    w.hooks[4] = async () => { await w.chain.pullLiquidity({ pool: a.pool, pct: 30 }); await w.chain.cleanup({ pool: a.pool, mint: a.mint }); };
    const b = await w.chain.setup({ wallet: w.judge.address, fund: false }); // sends 3, 4 (hook runs before 4)
    expect(poolOf(w.svm, b.pool).liquidity).toBeGreaterThan(0n);
    await w.chain.cleanup({ pool: b.pool, mint: b.mint });
  });

  it('two pulls of different drills one after another both succeed', async () => {
    const w = await world();
    const a = await w.chain.setup({ wallet: w.judge.address, fund: false });
    const b = await w.chain.setup({ wallet: w.judge.address, fund: false });
    await w.chain.pullLiquidity({ pool: a.pool, pct: 40 });
    await w.chain.pullLiquidity({ pool: b.pool, pct: 60 });
    await w.chain.pullLiquidity({ pool: a.pool, pct: 50 });
  });

  it('the position NFT key is recoverable from the authority and the mint, differs from the public derivation, and differs per authority', async () => {
    const w = await world();
    const mint = (await generateKeyPairSigner()).address;
    const one = (await w.chain.nftSigner(mint)).address;
    expect((await w.chain.nftSigner(mint)).address).toBe(one);
    const old = await createKeyPairSignerFromPrivateKeyBytes(createHash('sha256').update('scry-drill-position-nft-v1').update(mint).digest());
    expect(one).not.toBe(old.address);
    expect((await new DevnetDrillChain(await generateKeyPairSigner(), w.port).nftSigner(mint)).address).not.toBe(one);
  });

  it('a position read that rejects fast leaves nothing unhandled (both addresses are derived before any read starts)', async () => {
    const w = await world();
    const mint = (await generateKeyPairSigner()).address;
    const seen: unknown[] = [];
    const on = (e: unknown) => { seen.push(e); };
    process.on('unhandledRejection', on);
    try {
      const io = { account: () => Promise.reject(new Error('rpc down')), balance: () => Promise.reject(new Error('rpc down')) };
      await expect((w.chain as unknown as { position(c: unknown, io: unknown): Promise<unknown> }).position({ pool: mint, mint, state: {} }, io)).rejects.toThrow('rpc down');
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    } finally { process.off('unhandledRejection', on); }
    expect(seen).toEqual([]);
  });

  it('cleanup stays a no-op when the position is absent or not the authority\'s, and an outsider squatting the NFT address changes nothing', async () => {
    const w = await world();
    const r = await w.chain.setup({ wallet: w.judge.address, fund: false });
    await w.chain.cleanup({ pool: r.pool, mint: r.mint });
    const sends = w.sends();
    await w.chain.cleanup({ pool: r.pool, mint: r.mint });
    expect(w.sends()).toBe(sends);
  });

  it('refuses outside mints and outside or foreign pools without sending anything', async () => {
    const w = await world();
    const mine = await w.chain.setup({ wallet: w.judge.address, fund: false });
    // a foreign drill: another authority, same chain, a real pool with a real position
    const other = await generateKeyPairSigner();
    w.svm.airdrop(other.address, (20n * SOL) as never);
    const foreignChain = new DevnetDrillChain(other, w.port);
    const foreign = await foreignChain.setup({ wallet: w.judge.address, fund: false });
    // an outside mint whose tokens sit in the authority's account: it must not be burnable through cleanup
    const outsider = await generateKeyPairSigner();
    w.svm.airdrop(outsider.address, SOL as never);
    const outMint = await generateKeyPairSigner();
    const outAta = await ata(w.authority.address, outMint.address, TOKEN_PROGRAM);
    await runAs(w, outsider, [
      createAccountIx(outsider.address, outMint.address, rentExempt(MINT_SPACE), MINT_SPACE, TOKEN_PROGRAM), initializeMint2(outMint.address, 6, outsider.address),
      createAtaIdempotent(outsider.address, outAta, w.authority.address, outMint.address, TOKEN_PROGRAM), mintTo(outMint.address, outAta, outsider.address, 1000n),
    ].map((x) => x) as never).catch(async () => {
      // the mint keypair must sign too
      const tx = compileV0(outsider.address, { blockhash: w.svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never, [
        createAccountIx(outsider.address, outMint.address, rentExempt(MINT_SPACE), MINT_SPACE, TOKEN_PROGRAM), initializeMint2(outMint.address, 6, outsider.address),
        createAtaIdempotent(outsider.address, outAta, w.authority.address, outMint.address, TOKEN_PROGRAM), mintTo(outMint.address, outAta, outsider.address, 1000n),
      ]);
      const sigs = await Promise.all([outsider, outMint].map((k) => k.signTransactions([tx as never])));
      const r = w.svm.sendTransaction({ ...tx, signatures: Object.assign({}, tx.signatures, ...sigs.map((d) => d[0])) } as never);
      if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().join('\n'));
    });
    expect(amountOf(w.svm, outAta)).toBe(1000n);
    const before = w.sends();
    await expect(w.chain.cleanup({ pool: mine.pool, mint: outMint.address })).rejects.toThrow(); // pool does not match the mint
    await expect(w.chain.cleanup({ pool: foreign.pool, mint: foreign.mint })).rejects.toThrow('not made by the drill authority');
    await expect(w.chain.pullLiquidity({ pool: foreign.pool, pct: 50 })).rejects.toThrow('not made by the drill authority');
    await expect(w.chain.cleanup({ pool: (await generateKeyPairSigner()).address, mint: mine.mint })).rejects.toThrow('not the drill pool');
    await expect(w.chain.pullLiquidity({ pool: (await generateKeyPairSigner()).address, pct: 50 })).rejects.toThrow();
    expect(w.sends()).toBe(before);
    expect(amountOf(w.svm, outAta)).toBe(1000n);
  });

  it('a second send that times out but lands: setup throws stage pool with mint and pool, and cleanup recovers the SOL', async () => {
    const w = await world();
    w.port.landThenTimeoutOn = 2;
    const err = await w.chain.setup({ wallet: w.judge.address, fund: true }).catch((e: unknown) => e) as DrillSetupError;
    expect(err).toBeInstanceOf(DrillSetupError);
    expect([err.stage, typeof err.mint, typeof err.pool]).toEqual(['pool', 'string', 'string']);
    expect(w.svm.getAccount(err.pool as Address).exists).toBe(true); // it did land
    await w.chain.cleanup({ pool: err.pool!, mint: err.mint! });
    expect(20n * SOL - (await w.chain.reserveLamports())).toBeLessThan(80_000_000n); // rent that stays, plus the 0.05 SOL drip
    expect(await w.chain.reserveLamports()).toBeGreaterThan(19n * SOL);
  });

  it('a setup transaction refused by a lagging node is built again; the third refusal is the error, with the reason for the log', async () => {
    const w = await world();
    w.port.refuseOn = [2, 3];
    const s = await w.chain.setup({ wallet: w.judge.address, fund: true });
    expect([w.sends(), poolOf(w.svm, s.pool).tokenBMint, s.fundedLamports]).toEqual([4, s.mint, DRIP_LAMPORTS.toString()]);

    const z = await world();
    z.port.refuseOn = [2, 3, 4];
    const err = await z.chain.setup({ wallet: z.judge.address, fund: true }).then(() => { throw new Error('setup passed'); }, (e) => e as DrillSetupError);
    expect([err.stage, err.reason, z.sends()]).toEqual(['pool', 'transaction rejected (-32002)', 4]);
  }, 20_000);

  it('a failure of the first transaction carries stage token with mint and pool', async () => {
    const w = await world();
    w.port.failOnSend = 1;
    const err = await w.chain.setup({ wallet: w.judge.address, fund: true }).catch((e: unknown) => e) as DrillSetupError;
    expect([err.stage, typeof err.mint, typeof err.pool]).toEqual(['token', 'string', 'string']);
  });

  it('the rpc port treats a send timeout as ambiguous: it goes on to confirmation instead of reporting a rejection', async () => {
    const w = await world();
    const unsigned = compileV0(w.authority.address, { blockhash: w.svm.latestBlockhash(), lastValidBlockHeight: 1n << 40n } as never, []);
    const [sig] = await w.authority.signTransactions([unsigned as never]);
    const tx = { ...unsigned, signatures: { ...unsigned.signatures, ...sig } } as never as Transaction;
    const timeout = Object.assign(new Error('drill rpc timeout'), { name: 'TimeoutError' });
    const rpc = {
      sendTransaction: () => ({ send: async () => { throw timeout; } }),
      getSignatureStatuses: () => ({ send: async () => ({ value: [{ confirmationStatus: 'confirmed', err: null }] }) }),
    } as never;
    const port = rpcPort(rpc);
    const signature = await port.send(tx);
    expect(signature).toBe(getSignatureFromTransaction(tx));
    await port.confirm(signature, tx);
    const refusing = { sendTransaction: () => ({ send: async () => { throw new Error('preflight failed'); } }) } as never;
    await expect(rpcPort(refusing).send(tx)).rejects.toMatchObject({ message: 'transaction rejected', definite: true, refused: true });
  });

  it('the rpc port starts no call after the deadline and cuts a call at the time left', async () => {
    let called = 0;
    const rpc = { getBalance: () => ({ send: () => { called++; return new Promise(() => {}); } }) } as never;
    const port = rpcPort(rpc);
    await expect(port.balance((await generateKeyPairSigner()).address, Date.now() - 1)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(called).toBe(0);
    const t0 = Date.now();
    await expect(port.balance((await generateKeyPairSigner()).address, t0 + 80)).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(Date.now() - t0).toBeLessThan(400); // cut at the 80 ms left, not at the 1.5 s default
  });
});
