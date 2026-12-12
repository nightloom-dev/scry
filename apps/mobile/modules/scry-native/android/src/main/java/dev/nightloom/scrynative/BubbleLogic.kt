package dev.nightloom.scrynative

/** Закреплённый токен пузыря (§4.3.4): форма `Pin` из types.ts. */
data class BubblePin(val mint: String, val level: String?, val incidentLevel: Int, val symbol: String? = null)

// Чистая логика пузыря (без android-классов, гоняется в JUnit).
object BubbleLogic {
  const val MAX_PINS = 5
  const val GREY = 0xFF8A8F98.toInt()
  private const val GREEN = 0xFF2ECC71.toInt()
  private const val AMBER = 0xFFF5A623.toInt()
  private const val RED = 0xFFE5484D.toInt()

  fun fromMap(m: Map<String, Any?>): BubblePin? {
    val mint = (m["mint"] as? String)?.takeIf { LaunchParser.BASE58_ADDR.matches(it) } ?: return null
    return BubblePin(mint, m["level"] as? String, (m["incidentLevel"] as? Number)?.toInt() ?: 0, m["symbol"] as? String)
  }

  /** Мусор отбрасывается, дубли по mint схлопываются (первый выигрывает), не больше MAX_PINS. */
  fun normalize(raw: List<Map<String, Any?>>): List<BubblePin> =
    raw.mapNotNull(::fromMap).distinctBy { it.mint }.take(MAX_PINS)

  /** Цвет кольца по вердикту; null (ещё не проверен) — серый. */
  fun ringColor(level: String?): Int = when (level) {
    "CLEAN" -> GREEN
    "CAUTION" -> AMBER
    "DANGER" -> RED
    else -> GREY
  }

  fun pulses(p: BubblePin) = p.incidentLevel >= 1

  /** Подпись кружка: символ, иначе первые 4 символа mint. */
  fun label(p: BubblePin): String = (p.symbol?.takeIf { it.isNotBlank() } ?: p.mint).take(4).uppercase()

  /** Ссылка X-Ray токена, разбирается LaunchParser (§4.3.5). */
  fun xrayLink(mint: String) = "scry://xray/token/$mint"

  /** Верхний левый угол окна внутри экрана: перетаскивание не уводит пузырь за край. */
  fun clamp(x: Int, y: Int, w: Int, h: Int, screenW: Int, screenH: Int) =
    Pair(x.coerceIn(0, maxOf(0, screenW - w)), y.coerceIn(0, maxOf(0, screenH - h)))
}
