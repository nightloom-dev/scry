package dev.nightloom.scrynative

import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/** Shield widget data: ARMED count, monitoring heartbeat, last critical event. */
data class WidgetData(
  val armed: Int,
  val heartbeatAtMs: Long?,
  val receivedAtMs: Long,
  val lastEvent: String?,
  val lastEventAtMs: Long?,
)

/** NONE: no data; ON; HB_OLD: heartbeat older than 60 s; NO_HB: heartbeat null; STALE: data older than 90 min. */
enum class Monitoring { NONE, ON, HB_OLD, NO_HB, STALE }

/** Pure widget logic: parsing WidgetPush and GET /v1/guards, state calculation. No org.json (the JVM has none). */
object WidgetLogic {
  const val PUSH_TYPE = "widget"

  /** routes.guards.path; the session does not know the cluster (SessionInput has no cluster), so count both. */
  const val GUARDS_PATH = "/v1/guards"
  val CLUSTERS = listOf("mainnet", "devnet")

  /** Reliability: a heartbeat older than 60 s at receipt is a warning. */
  const val HEARTBEAT_MAX_MS = 60_000L

  /** Three updatePeriodMillis periods without fresh data: "Monitoring on" can no longer be claimed. */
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

  /** GuardsResponse `{guards: Guard[], heartbeatAt: IsoTime|null}`. Wrong shape or bad time gives null. */
  fun parseGuards(json: String): Snapshot? {
    if (!GUARDS.containsMatchIn(json)) return null
    val hb = HEARTBEAT.find(json) ?: return null
    val raw = hb.groupValues[1]
    val ms = if (raw.isEmpty()) null else parseIso(raw) ?: return null
    return Snapshot(ARMED.findAll(json).count().coerceAtMost(ARMED_MAX), ms)
  }

  /**
      * ARMED sum over clusters. Heartbeat is the oldest among clusters with ARMED > 0 (a live one must not mask a dead one;
      * null on such a cluster means null); if there are no shields anywhere, the freshest of all.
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

  /** The event arrives only in push: a refresh from GET keeps the previous one. */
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

  /** ISO-8601 with a zone; the fraction is normalised to milliseconds (.12 -> .120, .123456 -> .123). */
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
