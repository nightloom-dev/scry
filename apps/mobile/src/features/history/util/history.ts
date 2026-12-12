import type { Incident } from '@scry/shared'

/** История: новые сверху. */
export const sortIncidents = (list: Incident[]): Incident[] => [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))

/** Голосовая почта §4.10 п.6: инциденты, где звонок пропущен (`call === 'missed'`), новые сверху. */
export const missedCalls = (list: Incident[]): Incident[] => sortIncidents(list.filter((i) => i.call === 'missed'))
