// «Updated N s ago» в ScoreBlock: возраст данных и период обновления подписи.
/** Возраст данных в целых секундах (не меньше 0). */
export const ageSec = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / 1000))

/** Через сколько мс обновить подпись: раз в секунду, пока возраст < минуты, затем раз в 30 с. */
export const tickMs = (age: number) => (age < 60 ? 1000 : 30_000)
