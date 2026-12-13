/** `--from` / `--to`: an ISO time or unix time (seconds, or milliseconds when larger than 1e11). Returns ms. */
export function parseTime(s: string): number {
  const t = /^\d+$/.test(s) ? Number(s) * (Number(s) > 1e11 ? 1 : 1000) : Date.parse(s);
  if (!Number.isFinite(t)) throw new Error(`not a time: ${s}`);
  return t;
}
