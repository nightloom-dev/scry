import type { Level } from '@scry/shared'

export type BuyLayout = {
  /** Какие кнопки покупки показать и как: `primary` — главная, `secondary` — рамка, `text` — «Buy anyway…» текстом. */
  buy: { kind: 'buy' | 'buy_arm'; style: 'primary' | 'secondary' | 'text' }[]
  /** Показывать «Switch to original» отдельной кнопкой (если не она главная — вторичной). */
  original: 'primary' | 'secondary' | null
  /** «Close» главной кнопкой (DANGER без оригинала). */
  close: boolean
  /** Devnet: Buy cannot work for a real token, show the note and the Rug Drill action instead. */
  devnetNote: boolean
}

/** Иерархия кнопок шторки по уровню (UX-ревью): на DANGER покупка не главное действие, на CLEAN — Buy + Arm. */
export function actionLayout(level: Level, o: { hasOriginal: boolean; guardSupported: boolean; canTrade: boolean; net?: 'devnet' | 'mainnet' }): BuyLayout {
  // The server answers 501 mainnet_unsupported for arm on mainnet.
  const arm = o.guardSupported && o.net !== 'mainnet'
  if (o.net === 'devnet' && o.canTrade) {
    return { buy: [], close: level === 'DANGER' && !o.hasOriginal, devnetNote: true, original: o.hasOriginal ? (level === 'DANGER' ? 'primary' : 'secondary') : null }
  }
  if (level === 'DANGER') {
    return {
      // Купленный «всё равно» опасный токен защищён по умолчанию: Buy + Arm, если пул поддерживает Escape Hatch.
      buy: o.canTrade ? [{ kind: arm ? 'buy_arm' : 'buy', style: 'text' }] : [],
      close: !o.hasOriginal,
      devnetNote: false,
      original: o.hasOriginal ? 'primary' : null,
    }
  }
  const buy: BuyLayout['buy'] = !o.canTrade
    ? []
    : level === 'CLEAN'
      ? arm
        ? [{ kind: 'buy', style: 'secondary' }, { kind: 'buy_arm', style: 'primary' }]
        : [{ kind: 'buy', style: 'primary' }]
      : [{ kind: 'buy', style: 'secondary' }, ...(arm ? [{ kind: 'buy_arm' as const, style: 'secondary' as const }] : [])]
  return { buy, close: false, devnetNote: false, original: o.hasOriginal ? 'secondary' : null }
}
