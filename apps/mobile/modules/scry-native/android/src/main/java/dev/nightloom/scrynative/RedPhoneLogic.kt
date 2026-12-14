package dev.nightloom.scrynative

/** Pure Red Phone screen logic (design v2: RedPhoneFull/Manual/Answered/Dark); no Android classes. */

enum class RedPhoneTone { RED, DARK }

/**
 * RED is full-screen red (danger over the whole screen, ADR-0021) only for a critical alarm (level 3);
 * levels 1–2 use the dark variant: red stays an accent (line, title, label), the background is not filled.
 */
fun redPhoneTone(p: AlarmPayload): RedPhoneTone = if (p.level == "3") RedPhoneTone.RED else RedPhoneTone.DARK

/** Status card icon: diamond (Full: auto-exit done) or triangle (Manual: manual exit needed). */
enum class StatusGlyph { DIAMOND, TRIANGLE }

fun statusGlyph(p: AlarmPayload): StatusGlyph = if (p.autoExecuted) StatusGlyph.DIAMOND else StatusGlyph.TRIANGLE

/** Server `statusText` ("Auto-exit executed in 1.4 s · saved $16") → status card title and second line. */
fun splitStatus(text: String): Pair<String, String?> {
  val i = text.indexOf(" · ")
  if (i < 0) return text to null
  return text.substring(0, i) to text.substring(i + 3).takeIf { it.isNotBlank() }
}

/** `$SYM` without a doubled "$". */
fun tickerLabel(symbol: String) = if (symbol.startsWith("$")) symbol else "$$symbol"

/** Call push text (Notifications layout, with source suffix): "$TARN · reason · Data: CoinGecko". */
fun notificationText(p: AlarmPayload, source: String) = "${tickerLabel(p.symbol)} · ${p.reason} · $source"

/** Missed call: the outcome instead of the reason, "$TARN · Auto-exit executed in 1.4 s, saved $16 · Data: CoinGecko"; without an outcome it matches the call. */
fun missedText(p: AlarmPayload, source: String) =
  if (p.statusText.isBlank()) notificationText(p, source) else "${tickerLabel(p.symbol)} · ${p.statusText.replace(" · ", ", ")} · $source"

/** Letter in the circle when there is no logo: the first meaningful letter of the ticker. */
fun avatarLetter(symbol: String): String =
  symbol.trimStart('$').firstOrNull()?.uppercaseChar()?.toString() ?: "?"

/** `4mQd…t2Ze`; short addresses are left alone. */
fun shortMint(mint: String) = if (mint.length <= 9) mint else mint.take(4) + "…" + mint.takeLast(4)

/** Counter: before the answer `T+MM:SS` (time since trigger), after it `MM:SS` (call time); minutes capped at 99. */
fun formatRingTimer(seconds: Int, call: Boolean = false): String {
  val s = seconds.coerceIn(0, 99 * 60 + 59)
  val t = String.format(java.util.Locale.ROOT, "%02d:%02d", s / 60, s % 60)
  return if (call) t else "T+$t"
}

/** Whole seconds since t0 by the wall clock (independent of "Animator duration scale"). */
fun elapsedSeconds(t0Ms: Long, nowMs: Long): Int = ((nowMs - t0Ms).coerceAtLeast(0) / 1000).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

/** r-v: 5 bar durations in a cycle, ms. */
private val VOICE_DURATIONS_MS = longArrayOf(600, 840, 1080, 720, 960)

fun voiceBarDurationMs(i: Int): Long = VOICE_DURATIONS_MS[i % VOICE_DURATIONS_MS.size]

/** r-v: delay = ((i·3) mod 7) · 70 ms (0, 210, 420, 140, 350, 70, 280, 0 …). */
fun voiceBarDelayMs(i: Int): Long = ((i * 3) % 7) * 70L

/** k-blink: step function: alpha 1 for the first half of the cycle, 0.25 for the second (interpolator for 1 → 0.25). */
fun blinkFraction(t: Float): Float = if (t < 0.5f) 0f else 1f

const val RING_PERIOD_MS = 1600L
const val BLINK_PERIOD_MS = 1000L
const val VOICE_BAR_COUNT = 40

/** A test is only the local `alarm.test` (`test-…`); a Drill with a server id is the live flow.
  * Layout after the answer: test (only "Done"), Escape Hatch sold (Exit secondary), manual exit needed (Exit primary). */
enum class AnsweredLayout { TEST, EXIT_SECONDARY, EXIT_PRIMARY }

fun answeredLayout(p: AlarmPayload) = when {
  isLocalTest(p.incidentId) -> AnsweredLayout.TEST
  p.autoExecuted -> AnsweredLayout.EXIT_SECONDARY
  else -> AnsweredLayout.EXIT_PRIMARY
}

/** "DRILL · devnet" label: a live server Drill; the local `alarm.test` (also drill=1 by default) does not show it. */
fun showDrillMarker(p: AlarmPayload) = p.drill && !isLocalTest(p.incidentId)

/** Delay to the next stopwatch tick: to the nearest second boundary from t0 (no postDelayed drift). */
fun nextTickDelayMs(t0Ms: Long, nowMs: Long): Long = 1000L - (nowMs - t0Ms).coerceAtLeast(0) % 1000L

/** alarm.test: fields JS did not pass (missing or empty) come from string resources (en/ru). */
fun withTestDefaults(payload: Map<String, Any?>?, defaults: Map<String, String>): Map<String, Any?> {
  val out = payload.orEmpty().toMutableMap()
  for ((k, d) in defaults) if (out[k]?.toString().isNullOrEmpty()) out[k] = d
  return out
}
