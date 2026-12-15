// "Updated N s ago" in ScoreBlock: the age of the data and the refresh period of the label.
/** Age in whole seconds (never below 0) of the X-Ray data or of a confirmed flag (the `ago` parameter, ADR-0016). */
export const ageSec = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 1000))

/** Milliseconds until the label is refreshed: every second while the age is under a minute, then every 30 s. */
export const tickMs = (age: number) => (age < 60 ? 1000 : 30_000)
