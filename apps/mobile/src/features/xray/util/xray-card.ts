// X-Ray card logic: fact grouping, choosing the quick/deep verdict, Level -> color/icon/text.
import type { Fact, Verdict } from '@scry/shared';

/** Group order, "who is on the other side" first. */
export const GROUP_ORDER: Fact['group'][] = ['creator', 'liquidity', 'smart_money', 'crowd', 'flow', 'context', 'community'];
const SEVERITY_RANK: Record<Fact['severity'], number> = { critical: 0, warn: 1, info: 2, positive: 3 };

export type FactGroupView = { group: Fact['group']; titleKey: string; facts: Fact[] };

/** Non-empty groups in GROUP_ORDER; within a group, from the worst severity to the best (stable). */
export function groupFacts(facts: Fact[]): FactGroupView[] {
  return GROUP_ORDER.flatMap((group) => {
    const own = facts.filter((f) => f.group === group).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
    return own.length ? [{ group, titleKey: `xray.group.${group}`, facts: own }] : [];
  });
}

/** News and insight are reading about the token, not findings: they stay out of the top facts (share card). */
const READING = new Set(['fact.news', 'fact.insight']);

/** The detail printed as the row value. A link detail (news, insight) carries a URL, which is not a value. */
export const factValue = (f: Fact) => (f.detail && !('url' in (f.detail.params ?? {})) ? f.detail : undefined);

/** The deep verdict replaces the quick one entirely and is marked refined; until it exists, the quick one is shown. */
export function pickVerdict(quick?: Verdict, deep?: Verdict): { verdict: Verdict | undefined; refined: boolean } {
  return deep ? { verdict: deep, refined: true } : { verdict: quick, refined: false };
}

/** Delay in ms before deep is refetched while verdict.partial is set (the server finishes top_traders in the background). */
export const DEEP_REFETCH_MS = 8000;
/** Maximum number of refetches after the first response. */
export const DEEP_REFETCH_MAX = 2;

type DeepState = { data?: { verdict: { partial: boolean } }; dataUpdateCount: number; errorUpdateCount: number };

/** Deep polling continues while the response is partial and attempts (successful and failed) do not exceed 1 + 2. */
export const deepPolling = (s: DeepState) => !!s.data?.verdict.partial && s.dataUpdateCount + s.errorUpdateCount <= DEEP_REFETCH_MAX;

/** `refetchInterval` of the deep query: partial -> once more in ~8 s, at most 2 times; a full response stops it; failures count. */
export const deepRefetchInterval = (q: { state: DeepState }): number | false => (deepPolling(q.state) ? DEEP_REFETCH_MS : false);

/**
 * "Refining" on the card: deep is loading, a request is in flight, or the partial polling has not finished.
 * isFetching is always read: useQuery re-renders only on the fields it reads, and the end of polling
 * after a failure or an identical partial changes neither data nor isPending.
 */
export function deepRefining(r: { isPending: boolean; isFetching: boolean }, s: DeepState | undefined): boolean {
  const { isPending, isFetching } = r;
  return isPending || isFetching || (!!s && deepPolling(s));
}

export type ScoreNote = 'xray.refining' | 'xray.partial' | 'xray.partial_done' | 'updated' | null;

/** Token X-Ray loads a fast verdict, then a deep one. Wallet and RWA cards have a single verdict and pass no phase. */
export type XrayPhase = { refined: boolean; refining: boolean };

/** No deep verdict yet and one is on its way: the fast verdict is provisional whatever its `partial` says. */
export const isProvisional = (phase?: XrayPhase) => !!phase && phase.refining && !phase.refined;

/**
 * Note next to the verdict badge. The server may send a fast CLEAN 100 as partial:false, so a fast verdict
 * (provisional, or deep failed) is never shown without a note; a real deep verdict keeps its own state.
 */
export function scoreNote(v: { partial?: boolean; dataAsOf?: string }, phase?: XrayPhase): ScoreNote {
  if (!phase) return v.partial ? 'xray.partial_done' : null;
  if (!phase.refined) return phase.refining ? 'xray.refining' : 'xray.partial_done';
  if (v.partial) return phase.refining ? 'xray.partial' : 'xray.partial_done';
  return v.dataAsOf ? 'updated' : null;
}

/**
 * The "main" facts for the share card: by severity critical > warn > info > positive;
 * on a tie, in the order the server sent them (stable sort). Duplicate rules are dropped.
 */
export function topFacts(facts: Fact[], n = 3): Fact[] {
  const seen = new Set<string>();
  return facts
    .filter((f) => !READING.has(f.title.key) && !seen.has(f.rule) && !!seen.add(f.rule))
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, n);
}
