package dev.nightloom.scrynative

/** Pure logic for a push without a call (ADR-0022) and for repeated alarms; no Android classes. */

/** Channels: `quiet` is IMPORTANCE_LOW without sound, `headsup` is IMPORTANCE_HIGH without full-screen. */
enum class NoticeStyle(val wire: String, val channel: String) {
  QUIET("quiet", "scry_quiet"),
  HEADSUP("headsup", "scry_headsup"),
}

/** `NoticePush` from @scry/shared; FCM data values are untrusted: lengths are capped, the id is validated. */
data class NoticePayload(
  val incidentId: String,
  val style: NoticeStyle,
  val symbol: String,
  val reason: String,
  val detail: String?,
  val exit: Boolean,
) {
  companion object {
    const val TYPE = "notice"
    const val MAX_ID = 128
    const val MAX_SYMBOL = 32
    const val MAX_REASON = 200
    const val MAX_DETAIL = 300
    private val PUSH_KEYS = listOf("incidentId", "level", "style", "mint", "symbol", "reason", "exit", "cluster", "drill")
    private val LEVELS = listOf("1", "2")
    private val FLAGS = listOf("0", "1")

    /** Only `type=notice` with all required fields and valid values; otherwise null. */
    fun fromPush(data: Map<String, String>): NoticePayload? {
      if (data["type"] != TYPE || !PUSH_KEYS.all { !data[it].isNullOrEmpty() }) return null
      val id = data["incidentId"]!!
      if (id.length > MAX_ID) return null
      if (data["level"] !in LEVELS || data["drill"] !in FLAGS || data["exit"] !in FLAGS) return null
      val style = NoticeStyle.values().firstOrNull { it.wire == data["style"] } ?: return null
      return NoticePayload(
        incidentId = id,
        style = style,
        symbol = data["symbol"]!!.take(MAX_SYMBOL),
        reason = data["reason"]!!.take(MAX_REASON),
        detail = data["detail"]?.take(MAX_DETAIL)?.takeIf { it.isNotBlank() },
        exit = data["exit"] == "1",
      )
    }
  }
}

/** Notification buttons: Exit 100% only on a heads-up with a position; Open (scry://incident/{id}) on a heads-up; quiet has tap only. */
enum class NoticeAction { EXIT_100, OPEN }

fun noticeActions(n: NoticePayload): List<NoticeAction> = when {
  n.style != NoticeStyle.HEADSUP -> emptyList()
  n.exit -> listOf(NoticeAction.EXIT_100, NoticeAction.OPEN)
  else -> listOf(NoticeAction.OPEN)
}

/** Notifications layout: title "$VESSEL · Insiders are selling now". */
fun noticeTitle(n: NoticePayload) = "${tickerLabel(n.symbol)} · ${n.reason}"

/** Second line + source suffix: "detail · Data: CoinGecko". */
fun noticeText(n: NoticePayload, source: String) = if (n.detail == null) source else "${n.detail} · $source"

/** Notice gets its own id, distinct from the call and missed-call ids (offsets 0 and 1_000_000). */
const val NOTICE_OFFSET = 2_000_000

fun noticeId(incidentId: String) = callNotificationId(incidentId) + NOTICE_OFFSET

/** Call state per incident in this process. */
enum class CallState { RINGING, ANSWERED }

/** What to do with an incoming alarm: new call, update the ringing one, update the answered one (no notification). */
enum class AlarmAction { RING, UPDATE_RINGING, UPDATE_ANSWERED }

fun alarmAction(existing: CallState?): AlarmAction = when (existing) {
  null -> AlarmAction.RING
  CallState.RINGING -> AlarmAction.UPDATE_RINGING
  CallState.ANSWERED -> AlarmAction.UPDATE_ANSWERED
}

/** Where notice buttons lead: without pct the incident screen, with pct the exit signing screen. */
fun noticeLink(incidentId: String, pct: Int?) = if (pct == null) incidentDeepLink(incidentId) else exitDeepLink(incidentId, pct)

/** A notice for an incident that is ringing or already answered is not shown: the call takes priority (ADR-0022). */
fun shouldShowNotice(call: CallState?): Boolean = call == null

/** Remaining call timeout: a notification update must not extend the 45 s. */
fun remainingRingMs(startMs: Long, nowMs: Long, timeoutMs: Long): Long = (timeoutMs - (nowMs - startMs)).coerceIn(1L, timeoutMs)
