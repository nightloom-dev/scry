// Crowd Radar inside the verdict (SPEC 5.5.1, 5.5.3 R19): the radar summary is read from the database, never from CoinGecko.
import type { XrayTokenResponse } from '@scry/shared';
import { R19_DANGER_SHARE, R19_MIN_VOTES, R19_PTS } from '../radar/config.js';
import { EP } from './endpoints.js';
import { ref, type Got, type Sink, type Slot } from './sink.js';

export type RadarSummary = NonNullable<XrayTokenResponse['radar']>;
/** All R19 needs: the votes. The overlay and Discover read only this (`radarVotes`). */
export type CrowdVotes = Pick<RadarSummary, 'votes'>;

/** Reads the radar of a token without the votes of the creator and of insiders (budget in ms, `now` for the fetch time); wired in `app.ts`. */
export type RadarReader = (mint: string, budgetMs: number, now: number) => Promise<Slot<RadarSummary>>;

/**
 * R19: at least R19_MIN_VOTES votes and at least R19_DANGER_SHARE of them `danger`. The summary counts only votes of real SGTs,
 * so unweighted votes never reach it. A radar that could not be read skips the rule and marks the verdict partial.
 */
export function crowdRule(s: Sink, radar: Slot<CrowdVotes>): void {
  const g: Got<CrowdVotes> | null = s.take(radar, 'R19');
  if (!g) return;
  const { danger, clone, safe } = g.v.votes;
  const total = danger + clone + safe;
  if (total >= R19_MIN_VOTES && danger / total >= R19_DANGER_SHARE) {
    s.add({ rule: 'R19', severity: 'warn', group: 'crowd', key: 'fact.crowd_danger', params: { danger, total, pct: Math.round((danger / total) * 100) }, pts: R19_PTS, sources: ref(EP.radar, g.at) });
  }
}
