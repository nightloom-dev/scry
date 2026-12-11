import type { Incident } from '@scry/shared'

/** История: новые сверху. */
export const sortIncidents = (list: Incident[]): Incident[] => [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
