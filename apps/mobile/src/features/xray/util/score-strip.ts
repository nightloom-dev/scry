// Полоса засечек счёта (TokenCard.dc.html): засечка 1 px каждые 6 px, маркер 2 px на позиции score/100.
export const TICK_STEP = 6
export const MARKER_W = 2

/** Сколько засечек помещается в ширину (repeating-linear-gradient: 1 px линии + 5 px пусто). */
export const tickCount = (width: number) => (width > 0 ? Math.ceil(width / TICK_STEP) : 0)

/** Левый край маркера: центр на score% ширины, счёт вне 0..100 прижимается к краю. */
export const markerLeft = (score: number, width: number) => (Math.min(100, Math.max(0, score)) / 100) * width - MARKER_W / 2
