// The on-chain half of the drill, used only by the worker process (the API holds no key). The real implementation is
// DevnetDrillChain in chain-devnet.ts (mint, DAMM v2 pool, faucet transfer, liquidity pull, cleanup); tests use a fake.
export type DrillSetupResult = {
  mint: string; pool: string; symbol: string;
  /** The drill authority: its liquidity removal on the pool is treated as the creator's own. */
  authority: string;
  /** Lamports as a decimal string; "0" and a null signature when `fund` was false. */
  fundedLamports: string; fundingTx: string | null;
};

export interface DrillChain {
  /**
   * Throws on failure. An error may carry `mint`, `pool` and `stage`: stage 'token' = the second transaction was never sent (no pool, no drip);
   * stage 'pool' = it was sent, so the pool and the drip may exist (the job stores them on the failed row for the 24 h cleanup).
   * Stage 'balance' = the chain refused before sending anything (e.g. the authority is short of SOL): nothing exists, nothing to store (mint and pool are null).
   * An error without these fields means the chain did nothing that needs cleaning. `cleanup` is a no-op for a pool that never landed.
   */
  setup(a: { wallet: string; fund: boolean }): Promise<DrillSetupResult>;
  /**
   * Removes `pct` of the pool's liquidity as the drill authority; returns the signature. `pct` is a WHOLE PERCENT, an integer from 1 to 100
   * (the job never passes more than DRILL_MAX_PULL_PCT = 80).
   */
  pullLiquidity(a: { pool: string; pct: number }): Promise<string>;
  cleanup(a: { pool: string; mint: string }): Promise<void>;
  /** Devnet lamports the authority holds. */
  reserveLamports(): Promise<bigint>;
}

/** The `name` of the error a chain call throws when it cannot say whether its action took effect (a pull was sent but not confirmed in time): drill/job.ts keeps the row and never repeats the call. */
export const DRILL_CHAIN_TIMEOUT = 'DrillChainTimeout';
