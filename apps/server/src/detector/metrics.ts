/** In-process timing metrics (SPEC 7.7: detector_event_to_decision_ms, keeper_decision_to_confirm_ms, alarm_send_to_ack_ms). */
export class Metrics {
  private h = new Map<string, number[]>();
  observe(name: string, ms: number): void {
    const a = this.h.get(name) ?? [];
    a.push(ms);
    if (a.length > 1000) a.shift(); // ponytail: last 1000 samples per metric; export to Prometheus when the worker gets /metrics
    this.h.set(name, a);
  }
  samples(name: string): number[] { return [...(this.h.get(name) ?? [])]; }
  p50(name: string): number | undefined {
    const a = this.samples(name).sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  }
}
export const metrics = new Metrics();
