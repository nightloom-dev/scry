package dev.nightloom.scrynative

/** Чистая логика экрана Red Phone (дизайн v2: RedPhoneFull/Manual/Answered/Dark); без Android-классов. */

enum class RedPhoneTone { RED, DARK }

/**
 * RED — полноэкранный красный (danger во весь экран, ADR-0021) только для критичной тревоги (level 3);
 * level 1–2 — тёмный вариант: красный остаётся акцентом (линия, заголовок, метка), фон не заливается.
 */
fun redPhoneTone(p: AlarmPayload): RedPhoneTone = if (p.level == "3") RedPhoneTone.RED else RedPhoneTone.DARK

/** Иконка карточки статуса: ромб (Full: автовыход выполнен) или треугольник (Manual: нужен ручной выход). */
enum class StatusGlyph { DIAMOND, TRIANGLE }

fun statusGlyph(p: AlarmPayload): StatusGlyph = if (p.autoExecuted) StatusGlyph.DIAMOND else StatusGlyph.TRIANGLE

/** `statusText` сервера («Auto-exit executed in 1.4 s · saved $16») → заголовок и вторая строка карточки. */
fun splitStatus(text: String): Pair<String, String?> {
  val i = text.indexOf(" · ")
  if (i < 0) return text to null
  return text.substring(0, i) to text.substring(i + 3).takeIf { it.isNotBlank() }
}

/** `$SYM` без двойного «$». */
fun tickerLabel(symbol: String) = if (symbol.startsWith("$")) symbol else "$$symbol"

/** Текст push звонка (макет Notifications + SPEC §4.13, суффикс источника): «$TARN · причина · Data: CoinGecko». */
fun notificationText(p: AlarmPayload, source: String) = "${tickerLabel(p.symbol)} · ${p.reason} · $source"

/** «Пропущенный»: итог вместо причины, «$TARN · Auto-exit executed in 1.4 s, saved $16 · Data: CoinGecko»; итога нет — как у звонка. */
fun missedText(p: AlarmPayload, source: String) =
  if (p.statusText.isBlank()) notificationText(p, source) else "${tickerLabel(p.symbol)} · ${p.statusText.replace(" · ", ", ")} · $source"

/** Буква в кружке без логотипа: первая значащая буква тикера. */
fun avatarLetter(symbol: String): String =
  symbol.trimStart('$').firstOrNull()?.uppercaseChar()?.toString() ?: "?"

/** `4mQd…t2Ze`; короткие адреса не трогаем. */
fun shortMint(mint: String) = if (mint.length <= 9) mint else mint.take(4) + "…" + mint.takeLast(4)

/** Счётчик: до ответа `T+MM:SS` («время с триггера»), после — `MM:SS` («время звонка»); минуты ограничены 99. */
fun formatRingTimer(seconds: Int, call: Boolean = false): String {
  val s = seconds.coerceIn(0, 99 * 60 + 59)
  val t = String.format(java.util.Locale.ROOT, "%02d:%02d", s / 60, s % 60)
  return if (call) t else "T+$t"
}

/** Целые секунды от t0 по реальным часам (не зависит от «Animator duration scale»). */
fun elapsedSeconds(t0Ms: Long, nowMs: Long): Int = ((nowMs - t0Ms).coerceAtLeast(0) / 1000).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

/** r-v: 5 длительностей полосы по кругу, мс. */
private val VOICE_DURATIONS_MS = longArrayOf(600, 840, 1080, 720, 960)

fun voiceBarDurationMs(i: Int): Long = VOICE_DURATIONS_MS[i % VOICE_DURATIONS_MS.size]

/** r-v: задержка = ((i·3) mod 7) · 70 мс (как в макете: 0, 210, 420, 140, 350, 70, 280, 0 …). */
fun voiceBarDelayMs(i: Int): Long = ((i * 3) % 7) * 70L

/** k-blink: ступенька — первая половина цикла alpha 1, вторая 0.25 (interpolator для 1 → 0.25). */
fun blinkFraction(t: Float): Float = if (t < 0.5f) 0f else 1f

const val RING_PERIOD_MS = 1600L
const val BLINK_PERIOD_MS = 1000L
const val VOICE_BAR_COUNT = 40

/** Тест — только локальный `alarm.test` (`test-…`); Drill с серверным id — боевой поток.
 * Раскладка после ответа: тест (только «Готово»), Escape Hatch продал (Exit вторичны), нужен ручной выход (Exit главные). */
enum class AnsweredLayout { TEST, EXIT_SECONDARY, EXIT_PRIMARY }

fun answeredLayout(p: AlarmPayload) = when {
  isLocalTest(p.incidentId) -> AnsweredLayout.TEST
  p.autoExecuted -> AnsweredLayout.EXIT_SECONDARY
  else -> AnsweredLayout.EXIT_PRIMARY
}

/** Метка «DRILL · devnet»: боевой Drill с сервера; локальный `alarm.test` (тоже drill=1 по умолчанию) её не показывает. */
fun showDrillMarker(p: AlarmPayload) = p.drill && !isLocalTest(p.incidentId)

/** Задержка до следующего тика секундомера: до ближайшей границы секунды от t0 (без дрейфа postDelayed). */
fun nextTickDelayMs(t0Ms: Long, nowMs: Long): Long = 1000L - (nowMs - t0Ms).coerceAtLeast(0) % 1000L

/** alarm.test: поля, которые JS не передал (нет или пусто), берутся из строк ресурсов (en/ru). */
fun withTestDefaults(payload: Map<String, Any?>?, defaults: Map<String, String>): Map<String, Any?> {
  val out = payload.orEmpty().toMutableMap()
  for ((k, d) in defaults) if (out[k]?.toString().isNullOrEmpty()) out[k] = d
  return out
}
