// Pure logic of the compact sheet cards: which facts and rows to show.
import type { Fact, Verdict, XrayTokenResponse, XrayWalletResponse } from '@scry/shared';
import { groupFacts } from './xray-card';

/** Fact groups that become sheet rows: "Liquidity" and "Insiders". */
export const SHEET_GROUPS = ['liquidity', 'smart_money'] as const satisfies Fact['group'][];

/** Facts the server combines into the "Insiders exiting" phrase (token.ts headlineOf); as a separate row they would repeat the headline. */
const INSIDERS_FACTS = ['fact.lp_removed', 'fact.top_traders_exited'];

/** The headline already says this fact: the same suffix (`headline.low_liquidity` and `fact.low_liquidity`) or the combined insiders phrase. */
const saidByHeadline = (f: Fact, headlineKey: string) => f.title.key.replace(/^fact\./, 'headline.') === headlineKey || (headlineKey === 'headline.insiders_exiting' && INSIDERS_FACTS.includes(f.title.key));

/**
 * Facts shown in the sheet under the verdict headline: for a clone, the clone explanation comes first; then the main (most severe)
 * fact of each SHEET_GROUPS group, in that order. A fact the headline already says is skipped (the next one in the group is taken), and so are empty groups.
 */
export function sheetFacts(facts: Fact[], verdict: Pick<Verdict, 'headline' | 'status'>): Fact[] {
  const fresh = facts.filter((f) => !saidByHeadline(f, verdict.headline.key));
  const clone = verdict.status === 'CLONE' ? fresh.find((f) => f.title.key.startsWith('fact.clone')) : undefined;
  const groups = groupFacts(fresh.filter((f) => f !== clone));
  return [...(clone ? [clone] : []), ...SHEET_GROUPS.flatMap((g) => groups.find((x) => x.group === g)?.facts.slice(0, 1) ?? [])];
}

/** "You hold": the position amount in the token and its USD value (usd is null when there is no price); null when there is no position. */
export function holdView(personal: XrayTokenResponse['personal'], priceUsd: number | null): { amount: number; usd: number | null } | null {
  if (!personal || personal.holdingAmount <= 0) return null;
  return { amount: personal.holdingAmount, usd: priceUsd === null ? null : personal.holdingAmount * priceUsd };
}

export type WalletRow = { key: 'win' | 'free'; tone: 'ink' | 'caution'; pct?: number };

/** Rows of the compact wallet card, built only from contract fields: the profitable share and "received for free". */
export function walletRows(w: Pick<XrayWalletResponse, 'profitableShare' | 'token'>): WalletRow[] {
  const rows: WalletRow[] = [];
  if (w.profitableShare !== null) rows.push({ key: 'win', tone: 'ink', pct: Math.round(w.profitableShare * 100) });
  if (w.token) rows.push({ key: 'free', tone: w.token.freeReceived ? 'caution' : 'ink' });
  return rows;
}
