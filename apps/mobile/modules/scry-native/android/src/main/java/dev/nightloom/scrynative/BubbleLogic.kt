package dev.nightloom.scrynative

/** Pinned bubble token: the shape of `Pin` from types.ts. */
data class BubblePin(val mint: String, val level: String?, val incidentLevel: Int, val symbol: String? = null)

// Pure bubble logic (no android classes, runs in JUnit).
object BubbleLogic {
  const val MAX_PINS = 5

  fun fromMap(m: Map<String, Any?>): BubblePin? {
    val mint = (m["mint"] as? String)?.takeIf { LaunchParser.BASE58_ADDR.matches(it) } ?: return null
    return BubblePin(mint, m["level"] as? String, (m["incidentLevel"] as? Number)?.toInt() ?: 0, m["symbol"] as? String)
  }

  /** Invalid entries are dropped, duplicates by mint collapse (the first wins), at most MAX_PINS. */
  fun normalize(raw: List<Map<String, Any?>>): List<BubblePin> =
    raw.mapNotNull(::fromMap).distinctBy { it.mint }.take(MAX_PINS)

  /** Static incident marker (visible with reduced motion too): L1 is caution, L2+ is danger; no incident means null. */
  fun incidentTone(p: BubblePin): LevelTone? = when {
    p.incidentLevel >= 2 -> LevelTone.DANGER
    p.incidentLevel >= 1 -> LevelTone.CAUTION
    else -> null
  }

  /** Circle label: the symbol, otherwise the first 4 characters of the mint. */
  fun label(p: BubblePin): String = (p.symbol?.takeIf { it.isNotBlank() } ?: p.mint).take(4).uppercase()

  /** Letter in the circle: the first letter of the symbol without "$", otherwise the mint. */
  fun initial(p: BubblePin): String = (p.symbol?.trimStart('$')?.takeIf { it.isNotBlank() } ?: p.mint).take(1).uppercase()

  /** Menu name: "$SYMBOL"; without a symbol, the mint label without "$". */
  fun tokenName(p: BubblePin): String =
    p.symbol?.trimStart('$')?.takeIf { it.isNotBlank() }?.let { "$" + it.uppercase() } ?: label(p)

  /** X-Ray link for the token, parsed by LaunchParser. */
  fun xrayLink(mint: String) = "scry://xray/token/$mint"

  /** Top-left corner of the window inside the screen: dragging cannot push the bubble off the edge. */
  fun clamp(x: Int, y: Int, w: Int, h: Int, screenW: Int, screenH: Int) =
    Pair(x.coerceIn(0, maxOf(0, screenW - w)), y.coerceIn(0, maxOf(0, screenH - h)))
}
