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

enum class Monitoring { NONE, ON, WARN }

/** Чистая логика виджета: разбор WidgetPush и GET /v1/guards, расчёт состояния. Без org.json (на JVM его нет). */
object WidgetLogic {
  /** WidgetPush из @scry/shared без `type` (INV-11, сверка в contract.test.ts). */
  val PUSH_KEYS = listOf("armed", "heartbeatAt", "lastEvent")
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

  /** Сумма ARMED по кластерам, heartbeat — самый свежий. */
  fun combine(parts: List<Snapshot>, nowMs: Long): WidgetData? {
    if (parts.isEmpty()) return null
    val armed = parts.sumOf { it.armed }.coerceAtMost(ARMED_MAX)
    return WidgetData(armed, parts.mapNotNull { it.heartbeatAtMs }.maxOrNull(), nowMs, null, null)
  }

  /** Событие приходит только в push: при обновлении из GET оставляем прежнее. */
  fun keepEvent(fresh: WidgetData, prev: WidgetData?): WidgetData =
    if (fresh.lastEvent != null || prev == null) fresh
    else fresh.copy(lastEvent = prev.lastEvent, lastEventAtMs = prev.lastEventAtMs)

  fun monitoring(d: WidgetData?, nowMs: Long): Monitoring {
    if (d == null) return Monitoring.NONE
    val hb = d.heartbeatAtMs ?: return Monitoring.WARN
    if (nowMs - d.receivedAtMs > DATA_MAX_AGE_MS) return Monitoring.WARN
    return if (d.receivedAtMs - hb <= HEARTBEAT_MAX_MS) Monitoring.ON else Monitoring.WARN
  }

  fun guardsRequest(s: Session, cluster: String): IncidentAck.Req {
    require(cluster in CLUSTERS) { "bad cluster" }
    val h = mutableMapOf(IncidentAck.INSTALL_HEADER to s.installToken)
    s.jwt?.let { h[IncidentAck.AUTH_HEADER] = "Bearer $it" }
    return IncidentAck.Req("${s.apiBase.trimEnd('/')}$GUARDS_PATH?cluster=$cluster", h, "")
  }

  fun parseIso(s: String?): Long? {
    if (s.isNullOrBlank()) return null
    for (p in listOf("yyyy-MM-dd'T'HH:mm:ss.SSSX", "yyyy-MM-dd'T'HH:mm:ssX")) {
      val f = SimpleDateFormat(p, Locale.US)
      f.timeZone = TimeZone.getTimeZone("UTC")
      f.isLenient = false
      val pos = ParsePosition(0)
      val d = f.parse(s, pos)
      if (d != null && pos.index == s.length) return d.time
    }
    return null
  }
}
