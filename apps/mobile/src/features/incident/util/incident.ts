// Pure logic of the incident screen: chart points, timeline.
import type { IncidentDetail, Level } from '@scry/shared';

type Event = IncidentDetail['events'][number];

/** Alarm level 1..3 -> visual Level: 3 = DANGER, the rest CAUTION. */
export const incidentLevel = (n: number): Level => (n >= 3 ? 'DANGER' : 'CAUTION');

/** Timeline: oldest first; stable for equal `at`. */
export const sortEvents = (events: Event[]): Event[] => [...events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

/** Offset of an event from the trigger `from`: `T+1.4 s` (never below zero). */
export const tPlus = (at: string, from: string) => `T+${(Math.max(0, Date.parse(at) - Date.parse(from)) / 1000).toFixed(1)} s`;

/** Seconds between the trigger and the event, one digit after the point (for speech: `1.4`). */
export const tPlusSec = (at: string, from: string) => (Math.max(0, Date.parse(at) - Date.parse(from)) / 1000).toFixed(1);

/** Timeline trigger: the first `signal` event, otherwise the first event (the list is already sorted); T+ is measured from it. */
export const triggerAt = (events: Event[]): string | undefined => (events.find((e) => e.kind === 'signal') ?? events[0])?.at;

/**
 * Label key of the incident chart, by where its points lie. A drill replays a recorded rug: when the record has no trade after the
 * pull, every point is before the alarm, and "after the alarm" would say the opposite of what the line shows.
 */
export const chartLabelKey = (d: Pick<IncidentDetail, 'chart' | 'createdAt'>) => {
  const last = d.chart.at(-1);
  return last && last[0] <= Date.parse(d.createdAt) ? 'incident.chart_before' : 'incident.chart';
};
