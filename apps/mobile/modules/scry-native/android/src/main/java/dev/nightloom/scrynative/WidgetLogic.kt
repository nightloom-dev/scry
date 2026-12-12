package dev.nightloom.scrynative

import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/** Данные виджета щитов (SPEC §4.11): число ARMED, heartbeat мониторинга, последнее критическое событие. */
data class WidgetData(
  val armed: Int,
  val heartbeatAtMs: Long?,
  val receivedAtMs: Long,
  val lastEvent: String?,
  val lastEventAtMs: Long?,
)

/** NONE — данных нет; ON; HB_OLD — heartbeat старше 60 с; NO_HB — heartbeat null; STALE — данные старше 90 мин. */
enum class Monitoring { NONE, ON, HB_OLD, NO_HB, STALE }

/** Чистая логика виджета: разбор WidgetPush и GET /v1/guards, расчёт состояния. Без org.json (на JVM его нет). */
object WidgetLogic {
  const val PUSH_TYPE = "widget"

  /** routes.guards.path; сессия не знает кластер (SessionInput без cluster) → считаем по обоим. */
  const val GUARDS_PATH = "/v1/guards"
  val CLUSTERS = listOf("mainnet", "devnet")

  /** §11.6 надёжность: heartbeat старше 60 с на момент получения = предупреждение. */
  const val HEARTBEAT_MAX_MS = 60_000L

  /** Три периода updatePeriodMillis без свежих данных: «Monitoring on» уже нельзя утверждать. */
  const val DATA_MAX_AGE_MS = 90 * 60_000L
  const val EVENT_MAX_CHARS = 80
  private const val ARMED_MAX = 9999

  fun fromPush(data: Map<String, String>, nowMs: Long): WidgetData? {
    if (data["type"] != PUSH_TYPE) return null
    val armed = data["armed"]?.trim()?.toIntOrNull()?.takeIf { it in 0..ARMED_MAX } ?: return null
    val hb = parseIso(data["heartbeatAt"]) ?: return null
    val ev = data["lastEvent"]?.trim()?.take(EVENT_MAX_CHARS)?.takeIf { it.isNotEmpty() }
    return WidgetData(armed, hb, nowMs, ev, if (ev != null) nowMs else null)
  }

  data class Snapshot(val armed: Int, val heartbeatAtMs: Long?)

  private val ARMED = Regex(""""status"\s*:\s*"ARMED"""")
  private val GUARDS = Regex(""""guards"\s*:\s*\[""")
  private val HEARTBEAT = Regex(""""heartbeatAt"\s*:\s*(?:null|"([^"]*)")""")

  /** GuardsResponse `{guards: Guard[], heartbeatAt: IsoTime|null}`. Не по форме / битое время → null. */
  fun parseGuards(json: String): Snapshot? {
    if (!GUARDS.containsMatchIn(json)) return null
    val hb = HEARTBEAT.find(json) ?: return null
    val raw = hb.groupValues[1]
    val ms = if (raw.isEmpty()) null else parseIso(raw) ?: return null
    return Snapshot(ARMED.findAll(json).count().coerceAtMost(ARMED_MAX), ms)
  }

  /**
   * Сумма ARMED по кластерам. Heartbeat — самый старый среди кластеров с ARMED > 0 (живой не маскирует мёртвый;
   * null у такого кластера = null); если щитов нет нигде — самый свежий из всех.
   */
  fun combine(parts: List<Snapshot>, nowMs: Long): WidgetData? {
    if (parts.isEmpty()) return null
    val armed = parts.sumOf { it.armed }.coerceAtMost(ARMED_MAX)
    val guarded = parts.filter { it.armed > 0 }
    val hb = if (guarded.isEmpty()) parts.mapNotNull { it.heartbeatAtMs }.maxOrNull()
    else if (guarded.any { it.heartbeatAtMs == null }) null
    else guarded.minOf { it.heartbeatAtMs!! }
    return WidgetData(armed, hb, nowMs, null, null)
  }

  /** Событие приходит только в push: при обновлении из GET оставляем прежнее. */
  fun keepEvent(fresh: WidgetData, prev: WidgetData?): WidgetData =
    if (fresh.lastEvent != null || prev == null) fresh
    else fresh.copy(lastEvent = prev.lastEvent, lastEventAtMs = prev.lastEventAtMs)

  fun monitoring(d: WidgetData?, nowMs: Long): Monitoring {
    if (d == null) return Monitoring.NONE
    if (nowMs - d.receivedAtMs > DATA_MAX_AGE_MS) return Monitoring.STALE
    val hb = d.heartbeatAtMs ?: return Monitoring.NO_HB
    return if (d.receivedAtMs - hb <= HEARTBEAT_MAX_MS) Monitoring.ON else Monitoring.HB_OLD
  }

  fun guardsRequest(s: Session, cluster: String): IncidentAck.Req {
    require(cluster in CLUSTERS) { "bad cluster" }
    val h = mutableMapOf(IncidentAck.INSTALL_HEADER to s.installToken)
    s.jwt?.let { h[IncidentAck.AUTH_HEADER] = "Bearer $it" }
    return IncidentAck.Req("${s.apiBase.trimEnd('/')}$GUARDS_PATH?cluster=$cluster", h, "")
  }

  private val ISO = Regex("""^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:\d\d)$""")

  /** ISO-8601 с зоной; дробная часть приводится к миллисекундам (.12 → .120, .123456 → .123). */
  fun parseIso(s: String?): Long? {
    val m = ISO.matchEntire(s ?: return null) ?: return null
    val frac = m.groupValues[2].padEnd(3, '0').take(3)
    val f = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US)
    f.timeZone = TimeZone.getTimeZone("UTC")
    f.isLenient = false
    val pos = ParsePosition(0)
    val text = "${m.groupValues[1]}.$frac${m.groupValues[3]}"
    val d = f.parse(text, pos)
    return if (d != null && pos.index == text.length) d.time else null
  }
}
