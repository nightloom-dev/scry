import type { Level } from '@scry/shared'

export type BuyLayout = {
  /** Which buy buttons to show and how: `primary` is the main button, `secondary` is outlined, `text` is the "Buy anyway…" text button. */
  buy: { kind: 'buy' | 'buy_arm'; style: 'primary' | 'secondary' | 'text' }[]
  /** Show "Switch to original" as its own button (secondary, unless it is the primary one). */
  original: 'primary' | 'secondary' | null
  /** "Close" as the primary button (DANGER without an original). */
  close: boolean
  /** Devnet: Buy cannot work for a real token, show the note and the Rug Drill action instead. */
  devnetNote: boolean
  /** The fast verdict is provisional: Buy buttons stay in place but are disabled until deep lands or refining ends. */
  hold: boolean
}

/**
 * Sheet button hierarchy by level: on DANGER buying is not the primary action, on CLEAN it is Buy + Arm.
 * `provisional` (fast verdict, deep still loading): the neutral CAUTION layout with Buy held, so the layout
 * does not jump from CLEAN to DANGER when deep lands.
 */
export function actionLayout(fastLevel: Level, o: { hasOriginal: boolean; guardSupported: boolean; canTrade: boolean; net?: 'devnet' | 'mainnet'; provisional?: boolean }): BuyLayout {
  const level: Level = o.provisional ? 'CAUTION' : fastLevel
  // The server answers 501 mainnet_unsupported for arm on mainnet.
  const arm = o.guardSupported && o.net !== 'mainnet'
  if (o.net === 'devnet' && o.canTrade) {
    return { buy: [], close: level === 'DANGER' && !o.hasOriginal, devnetNote: true, hold: false, original: o.hasOriginal ? (level === 'DANGER' ? 'primary' : 'secondary') : null }
  }
  if (level === 'DANGER') {
    return {
      // A dangerous token bought anyway is protected by default: Buy + Arm, if the pool supports Escape Hatch.
      buy: o.canTrade ? [{ kind: arm ? 'buy_arm' : 'buy', style: 'text' }] : [],
      close: !o.hasOriginal,
      devnetNote: false,
      hold: false,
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
  return { buy, close: false, devnetNote: false, hold: !!o.provisional && buy.length > 0, original: o.hasOriginal ? 'secondary' : null }
}
