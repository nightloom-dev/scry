package dev.nightloom.scrynative

/** Чистая логика пуша без звонка (ADR-0022) и повторного alarm; без Android-классов. */

/** Каналы: `quiet` — IMPORTANCE_LOW без звука, `headsup` — IMPORTANCE_HIGH без full-screen. */
enum class NoticeStyle(val wire: String, val channel: String) {
  QUIET("quiet", "scry_quiet"),
  HEADSUP("headsup", "scry_headsup"),
}

/** `NoticePush` из @scry/shared; значения FCM data недоверенные — длины ограничены, id проверен. */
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

    /** Только `type=notice` с полным набором обязательных полей и допустимыми значениями; иначе null. */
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

/** Кнопки уведомления: Exit 100% — только у heads-up с позицией; Open (scry://incident/{id}) — у heads-up; quiet — только тап. */
enum class NoticeAction { EXIT_100, OPEN }

fun noticeActions(n: NoticePayload): List<NoticeAction> = when {
  n.style != NoticeStyle.HEADSUP -> emptyList()
  n.exit -> listOf(NoticeAction.EXIT_100, NoticeAction.OPEN)
  else -> listOf(NoticeAction.OPEN)
}

/** Макет Notifications: заголовок «$VESSEL · Insiders are selling now». */
fun noticeTitle(n: NoticePayload) = "${tickerLabel(n.symbol)} · ${n.reason}"

/** Вторая строка + суффикс источника (§4.13, A-81): «detail · Data: CoinGecko». */
fun noticeText(n: NoticePayload, source: String) = if (n.detail == null) source else "${n.detail} · $source"

/** Свой id у notice, не пересекается с id звонка и пропущенного (смещения 0 и 1_000_000). */
const val NOTICE_OFFSET = 2_000_000

fun noticeId(incidentId: String) = callNotificationId(incidentId) + NOTICE_OFFSET

/** Состояние звонка по инциденту в этом процессе. */
enum class CallState { RINGING, ANSWERED }

/** Что делать с пришедшим alarm: новый звонок, обновить звонящий, обновить отвеченный (уведомления нет). */
enum class AlarmAction { RING, UPDATE_RINGING, UPDATE_ANSWERED }

fun alarmAction(existing: CallState?): AlarmAction = when (existing) {
  null -> AlarmAction.RING
  CallState.RINGING -> AlarmAction.UPDATE_RINGING
  CallState.ANSWERED -> AlarmAction.UPDATE_ANSWERED
}

/** Куда ведут кнопки notice: без pct — экран инцидента, с pct — подпись выхода. */
fun noticeLink(incidentId: String, pct: Int?) = if (pct == null) incidentDeepLink(incidentId) else exitDeepLink(incidentId, pct)

/** Notice по инциденту, который звонит или уже отвечен, не показываем: звонок важнее (решение лида к ADR-0022). */
fun shouldShowNotice(call: CallState?): Boolean = call == null

/** Остаток тайм-аута звонка: обновление уведомления не должно продлевать «45 с». */
fun remainingRingMs(startMs: Long, nowMs: Long, timeoutMs: Long): Long = (timeoutMs - (nowMs - startMs)).coerceIn(1L, timeoutMs)
