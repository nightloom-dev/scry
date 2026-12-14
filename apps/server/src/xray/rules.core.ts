// Rules that read the token info and market documents (fast path: R01-R03, R20, R21; deep adds R05, R15) and R17 from the mint account.
import { PENALTY, RULE } from './rules.config.js';
import { EP } from './endpoints.js';
import { active, num, str, type Obj } from './parse.js';
import { ref, type Sink } from './sink.js';
import type { Ext22 } from './types.js';
import type { Slot } from './sink.js';

/** RWA allow-list row (`rwa_mints`); `updatedAt` is when the allow-list entry was last fetched from CoinGecko. */
export type RwaHit = { rwaId: string; issuerId: string; updatedAt: string };
/** `null` = not in the allow-list, `'unknown'` = the allow-list could not be read: rules apply and the verdict is partial. */
export type RwaState = RwaHit | null | 'unknown';

export type Core = { ia: Obj; ma: Obj; infoAt: string; marketAt?: string; rwa: RwaState; mint22?: Slot<Ext22> };

/** `is_honeypot` of /info: a boolean, or a string yes/no/unknown (live). 'bad' = missing or unrecognised. */
export function honeypotOf(v: unknown): 'yes' | 'no' | 'unknown' | 'bad' {
  const x = typeof v === 'string' ? v.trim().toLowerCase() : v;
  if (x === true || x === 'yes' || x === 'true') return 'yes';
  if (x === false || x === 'no' || x === 'false') return 'no';
  return x === 'unknown' ? 'unknown' : 'bad';
}

export function coreRules(s: Sink, c: Core, deep: boolean): void {
  const { ia } = c;
  const infoSrc = ref(EP.info, c.infoAt);
  const rwa = c.rwa !== 'unknown' ? c.rwa : null;
  if (c.rwa === 'unknown') s.skip('rwa_unreadable');
  // SPEC 5.5.3: for allow-listed RWA mints R01, R02, R17 are replaced by an info fact.
  if (rwa) s.add({ rule: 'RWA', severity: 'info', group: 'context', key: 'fact.rwa_issuer_rights', sources: ref(EP.rwa, rwa.updatedAt) });
  else {
    // Deep path: the mint account (fetched for R17) is the truth; without it the CoinGecko field, where only 'yes' / an address
    // (set) and 'no' / null (revoked) are known. Anything else cannot be decided: skip. The fast route keeps its old reading.
    const acc = deep && c.mint22 && c.mint22 !== 'failed' ? c.mint22 : null;
    const present = (field: 'mint' | 'freeze'): { set: boolean; src: ReturnType<typeof ref> } | null => {
      if (acc) return { set: acc.v.authorities[field], src: ref(EP.rpcMint, acc.at) };
      const v = ia[`${field}_authority`];
      if (!deep) return { set: active(v), src: infoSrc };
      if (active(v)) return { set: true, src: infoSrc };
      return v === 'no' || v === null ? { set: false, src: infoSrc } : null;
    };
    const m = present('mint');
    if (!m) s.skip('rule', 'R01'); else if (m.set) s.add({ rule: 'R01', severity: 'warn', group: 'creator', key: 'fact.mint_authority_active', pts: PENALTY.R01, sources: m.src });
    const f = present('freeze');
    if (!f) s.skip('rule', 'R02'); else if (f.set) s.add({ rule: 'R02', severity: 'critical', group: 'creator', key: 'fact.freeze_authority_active', pts: PENALTY.critical, sources: f.src });
  }
  // Live CoinGecko sends a string ("unknown" on every token seen, spike S4); a boolean is accepted too. "unknown" is an answer
  // ("no data for this token"): R03 cannot fire, the verdict stays complete (else every deep verdict would be partial forever).
  // A missing, null or unrecognised value is a source defect: skip, partial.
  const honey = honeypotOf(ia.is_honeypot);
  if (deep && honey === 'bad') s.skip('rule', 'R03');
  if (honey === 'yes') s.add({ rule: 'R03', severity: 'critical', group: 'flow', key: 'fact.honeypot', pts: PENALTY.critical, sources: infoSrc });
  if (str(ia.coingecko_coin_id) && ia.gt_verified === true) s.add({ rule: 'R20', severity: 'positive', group: 'context', key: 'fact.listed_verified', sources: infoSrc });
  const lp = ia.launchpad_details ?? c.ma.launchpad_details;
  if ((lp as { completed?: unknown } | undefined)?.completed === false) {
    s.add({ rule: 'R21', severity: 'info', group: 'context', key: 'fact.launchpad', sources: ia.launchpad_details ? infoSrc : ref(EP.market, c.marketAt!) });
  }
  if (!deep) return;
  const dev = str(ia.developer_address);
  const hold = num(ia.developer_holding_percentage);
  if (hold === null) s.skip('rule', 'R05'); // unknown creator share: not "safe"
  if (hold !== null && hold > RULE.R05.midPct) {
    const high = hold > RULE.R05.highPct;
    s.add({
      rule: 'R05', severity: 'warn', group: 'creator', key: 'fact.creator_holds', params: { pct: Math.round(hold * 10) / 10 },
      pts: high ? RULE.R05.highPts : RULE.R05.midPts, sources: infoSrc, ...(dev ? { actors: [{ address: dev, role: 'creator' as const }] } : {}),
    });
  }
  const gt = num(ia.gt_score);
  if (gt === null) s.skip('rule', 'R15'); // a token without a score is usually the newest one
  if (gt !== null && gt < RULE.R15.gtBelow) s.add({ rule: 'R15', severity: 'warn', group: 'context', key: 'fact.gt_score_low', params: { score: Math.round(gt) }, pts: RULE.R15.pts, sources: infoSrc });
}

/** R17: Token-2022 extensions (from the mint account over RPC). Allow-listed RWA mints are exempt. */
export function chainRules(s: Sink, rwa: RwaState, ext: Slot<Ext22>): void {
  if (rwa && rwa !== 'unknown') return;
  const got = s.take(ext, 'R17');
  if (got && got.v.flags.length) {
    s.add({ rule: 'R17', severity: 'critical', group: 'creator', key: 'fact.token_extension_risk', params: { list: got.v.flags.join(',') }, pts: PENALTY.critical, sources: ref(EP.rpcMint, got.at) });
  }
}
