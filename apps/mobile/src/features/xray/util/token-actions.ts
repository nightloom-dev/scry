import type { Level } from '@scry/shared'

export type BuyLayout = {
  /** Главная кнопка шторки (белая): оригинал клона / закрыть — только при DANGER и для безопасной покупки при CLEAN. */
  primary: 'original' | 'close' | 'buy' | 'buy_arm' | null
  /** Какие кнопки покупки показать и как: `primary` — главная, `secondary` — рамка, `text` — «Buy anyway…» текстом. */
  buy: { kind: 'buy' | 'buy_arm'; style: 'primary' | 'secondary' | 'text' }[]
  /** Показывать «Switch to original» отдельной кнопкой (если не она главная — вторичной). */
  original: 'primary' | 'secondary' | null
  /** «Close» главной кнопкой (DANGER без оригинала). */
  close: boolean
}

/** Иерархия кнопок шторки по уровню (UX-ревью): на DANGER покупка не главное действие, на CLEAN — Buy + Arm. */
export function actionLayout(level: Level, o: { hasOriginal: boolean; guardSupported: boolean; canTrade: boolean }): BuyLayout {
  const arm = o.guardSupported
  if (level === 'DANGER') {
    return {
      // Купленный «всё равно» опасный токен защищён по умолчанию: Buy + Arm, если пул поддерживает Escape Hatch.
      buy: o.canTrade ? [{ kind: arm ? 'buy_arm' : 'buy', style: 'text' }] : [],
      close: !o.hasOriginal,
      original: o.hasOriginal ? 'primary' : null,
      primary: o.hasOriginal ? 'original' : 'close',
    }
  }
  const buy: BuyLayout['buy'] = !o.canTrade
    ? []
    : level === 'CLEAN'
      ? arm
        ? [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'primary' }]
        : [{ kind: 'buy', style: 'primary' }]
      : [{ kind: 'buy', style: 'secondary' }, ...(arm ? [{ kind: 'buy_arm' as const, style: 'secondary' as const }] : [])]
  return { buy, close: false, original: o.hasOriginal ? 'secondary' : null, primary: buy.find((b) => b.style === 'primary')?.kind ?? null }
}
