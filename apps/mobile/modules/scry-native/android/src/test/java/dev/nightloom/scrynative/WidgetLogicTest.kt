package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WidgetLogicTest {
  private val t0 = WidgetLogic.parseIso("2026-12-12T10:00:00.000Z")!!

  private fun push(vararg kv: Pair<String, String>) =
    mapOf("type" to "widget", "armed" to "3", "heartbeatAt" to "2026-12-12T09:59:30.000Z") + kv

  @Test fun parsesIso() {
    assertEquals(1_797_069_600_000L, t0)
    assertEquals(t0, WidgetLogic.parseIso("2026-12-12T10:00:00Z"))
    assertEquals(t0, WidgetLogic.parseIso("2026-12-12T13:00:00+03:00"))
    assertEquals(t0 + 120, WidgetLogic.parseIso("2026-12-12T10:00:00.12Z"))
    assertEquals(t0 + 123, WidgetLogic.parseIso("2026-12-12T10:00:00.123456Z"))
    assertEquals(t0 + 5, WidgetLogic.parseIso("2026-12-12T10:00:00.005-00:00"))
    assertNull(WidgetLogic.parseIso("2026-12-12T10:00:00"))
    assertNull(WidgetLogic.parseIso("yesterday"))
    assertNull(WidgetLogic.parseIso(null))
  }

  @Test fun pushOk() {
    val d = WidgetLogic.fromPush(push("lastEvent" to " \$TARN exit executed "), t0)!!
    assertEquals(3, d.armed)
    assertEquals(t0 - 30_000, d.heartbeatAtMs)
    assertEquals("\$TARN exit executed", d.lastEvent)
    assertEquals(t0, d.lastEventAtMs)
  }

  @Test fun pushWithoutEvent() {
    val d = WidgetLogic.fromPush(push(), t0)!!
    assertNull(d.lastEvent)
    assertNull(d.lastEventAtMs)
  }

  @Test fun pushRejected() {
    assertNull(WidgetLogic.fromPush(push("type" to "alarm"), t0))
    assertNull(WidgetLogic.fromPush(push("armed" to "-1"), t0))
    assertNull(WidgetLogic.fromPush(push("armed" to "x"), t0))
    assertNull(WidgetLogic.fromPush(push("heartbeatAt" to "x"), t0))
    assertNull(WidgetLogic.fromPush(mapOf("type" to "widget"), t0))
  }

  @Test fun eventTruncated() {
    val d = WidgetLogic.fromPush(push("lastEvent" to "x".repeat(500)), t0)!!
    assertEquals(WidgetLogic.EVENT_MAX_CHARS, d.lastEvent!!.length)
  }

  private val guards =
    """{"guards":[{"id":"a","status":"ARMED","params":{"floorPct":5}},{"id":"b","status":"EXECUTED"},{"id":"c","status":"ARMED"},{"id":"d","status":"CALL_ONLY"}],"heartbeatAt":"2026-12-12T09:59:50.000Z"}"""

  @Test fun parsesGuards() {
    assertEquals(WidgetLogic.Snapshot(2, t0 - 10_000), WidgetLogic.parseGuards(guards))
    assertEquals(WidgetLogic.Snapshot(0, null), WidgetLogic.parseGuards("""{"guards":[],"heartbeatAt":null}"""))
  }

  @Test fun guardsGarbage() {
    assertNull(WidgetLogic.parseGuards("<html>"))
    assertNull(WidgetLogic.parseGuards("""{"error":"unauthorized"}"""))
    assertNull(WidgetLogic.parseGuards("""{"guards":[],"heartbeatAt":"bad"}"""))
    assertNull(WidgetLogic.parseGuards("""{"guards":[]}"""))
  }

  @Test fun combineTakesOldestHeartbeatAmongGuardedClusters() {
    val parts = listOf(WidgetLogic.Snapshot(2, 100L), WidgetLogic.Snapshot(1, 300L), WidgetLogic.Snapshot(0, 50L))
    val d = WidgetLogic.combine(parts, 999L)!!
    assertEquals(3, d.armed)
    assertEquals(100L, d.heartbeatAtMs) // a cluster without shields (50) does not count, a live one (300) does not mask a dead one
    assertEquals(999L, d.receivedAtMs)
    assertNull(WidgetLogic.combine(emptyList(), 1L))
  }

  @Test fun combineNullHeartbeatOfGuardedClusterWins() {
    val d = WidgetLogic.combine(listOf(WidgetLogic.Snapshot(1, null), WidgetLogic.Snapshot(1, 300L)), 9L)!!
    assertNull(d.heartbeatAtMs)
  }

  @Test fun combineNoGuardsTakesFreshest() {
    val d = WidgetLogic.combine(listOf(WidgetLogic.Snapshot(0, 100L), WidgetLogic.Snapshot(0, 300L)), 9L)!!
    assertEquals(0, d.armed)
    assertEquals(300L, d.heartbeatAtMs)
  }

  @Test fun keepsPreviousEvent() {
    val prev = WidgetLogic.fromPush(push("lastEvent" to "exit"), t0)!!
    val fresh = WidgetData(1, null, t0 + 5, null, null)
    val k = WidgetLogic.keepEvent(fresh, prev)
    assertEquals("exit", k.lastEvent)
    assertEquals(t0, k.lastEventAtMs)
    assertEquals(1, k.armed)
    val newer = WidgetData(1, null, t0 + 5, "new", t0 + 5)
    assertEquals("new", WidgetLogic.keepEvent(newer, prev).lastEvent)
    assertNull(WidgetLogic.keepEvent(fresh, null).lastEvent)
  }

  @Test fun monitoringState() {
    fun d(hbAgo: Long?, recvAgo: Long = 0) =
      WidgetData(1, hbAgo?.let { t0 - recvAgo - it }, t0 - recvAgo, null, null)
    assertEquals(Monitoring.NONE, WidgetLogic.monitoring(null, t0))
    assertEquals(Monitoring.ON, WidgetLogic.monitoring(d(60_000), t0))
    assertEquals(Monitoring.HB_OLD, WidgetLogic.monitoring(d(60_001), t0))
    assertEquals(Monitoring.NO_HB, WidgetLogic.monitoring(d(null), t0))
    assertEquals(Monitoring.ON, WidgetLogic.monitoring(d(5_000, recvAgo = 60_000), t0))
    assertEquals(Monitoring.ON, WidgetLogic.monitoring(d(5_000, recvAgo = WidgetLogic.DATA_MAX_AGE_MS), t0))
    assertEquals(Monitoring.STALE, WidgetLogic.monitoring(d(5_000, recvAgo = WidgetLogic.DATA_MAX_AGE_MS + 1), t0))
    assertEquals(Monitoring.STALE, WidgetLogic.monitoring(d(null, recvAgo = WidgetLogic.DATA_MAX_AGE_MS + 1), t0))
    // server clock slightly ahead: not a warning
    assertEquals(Monitoring.ON, WidgetLogic.monitoring(WidgetData(1, t0 + 2_000, t0, null, null), t0))
  }

  @Test fun guardsRequest() {
    val s = Session("https://api.scry.dev/", "inst", "jwt.abc", "en")
    val r = WidgetLogic.guardsRequest(s, "devnet")
    assertEquals("https://api.scry.dev/v1/guards?cluster=devnet", r.url)
    assertEquals("Bearer jwt.abc", r.headers["authorization"])
    assertEquals("inst", r.headers["x-install-token"])
    assertNull(WidgetLogic.guardsRequest(s.copy(jwt = null), "mainnet").headers["authorization"])
  }
}
