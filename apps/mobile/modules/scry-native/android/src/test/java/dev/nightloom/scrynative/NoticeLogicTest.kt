package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NoticeLogicTest {
  private val d = mapOf(
    "type" to "notice", "incidentId" to "inc_2", "level" to "2", "style" to "headsup",
    "mint" to "GMMthHrj6JBSHntQHCDy2NdAAVy3EY797bC7nU1zyZdT", "symbol" to "VESSEL",
    "reason" to "Insiders are selling now", "detail" to "Early buyers sold 9% in 10 min. Guard is call-only.",
    "exit" to "1", "cluster" to "devnet", "drill" to "0",
  )

  @Test fun parsesFixture() {
    val n = NoticePayload.fromPush(d)!!
    assertEquals("inc_2", n.incidentId)
    assertEquals(NoticeStyle.HEADSUP, n.style)
    assertTrue(n.exit)
    assertEquals("Early buyers sold 9% in 10 min. Guard is call-only.", n.detail)
  }

  @Test fun rejectsBadInput() {
    assertNull(NoticePayload.fromPush(emptyMap()))
    assertNull(NoticePayload.fromPush(d + ("type" to "alarm")))
    for (k in listOf("incidentId", "level", "style", "mint", "symbol", "reason", "exit", "cluster", "drill")) {
      assertNull(k, NoticePayload.fromPush(d - k))
    }
    assertNull(NoticePayload.fromPush(d + ("level" to "3")))
    assertNull(NoticePayload.fromPush(d + ("style" to "loud")))
    assertNull(NoticePayload.fromPush(d + ("exit" to "yes")))
    assertNull(NoticePayload.fromPush(d + ("drill" to "2")))
    assertNull(NoticePayload.fromPush(d + ("incidentId" to "x".repeat(129))))
  }

  @Test fun detailOptionalAndLengthsCapped() {
    assertNull(NoticePayload.fromPush(d - "detail")!!.detail)
    assertNull(NoticePayload.fromPush(d + ("detail" to "  "))!!.detail)
    val n = NoticePayload.fromPush(d + ("reason" to "r".repeat(999)) + ("symbol" to "s".repeat(999)) + ("detail" to "d".repeat(999)))!!
    assertEquals(NoticePayload.MAX_REASON, n.reason.length)
    assertEquals(NoticePayload.MAX_SYMBOL, n.symbol.length)
    assertEquals(NoticePayload.MAX_DETAIL, n.detail!!.length)
  }

  @Test fun channelAndActions() {
    assertEquals("scry_quiet", NoticeStyle.QUIET.channel)
    assertEquals("scry_headsup", NoticeStyle.HEADSUP.channel)
    assertEquals(listOf(NoticeAction.EXIT_100, NoticeAction.OPEN), noticeActions(NoticePayload.fromPush(d)!!))
    assertEquals(listOf(NoticeAction.OPEN), noticeActions(NoticePayload.fromPush(d + ("exit" to "0"))!!))
    // Exit 100% only on a heads-up, even if the server sent exit=1 for quiet
    assertTrue(noticeActions(NoticePayload.fromPush(d + ("style" to "quiet"))!!).isEmpty())
  }

  @Test fun texts() {
    val n = NoticePayload.fromPush(d)!!
    assertEquals("\$VESSEL · Insiders are selling now", noticeTitle(n))
    assertEquals("Early buyers sold 9% in 10 min. Guard is call-only. · Data: CoinGecko", noticeText(n, "Data: CoinGecko"))
    assertEquals("Data: CoinGecko", noticeText(NoticePayload.fromPush(d - "detail")!!, "Data: CoinGecko"))
  }

  @Test fun noticeIdDiffersFromCallIds() {
    val id = callNotificationId("inc_2")
    assertTrue(noticeId("inc_2") != id && noticeId("inc_2") != id + 1_000_000)
  }

  @Test fun repeatedAlarmDecision() {
    assertEquals(AlarmAction.RING, alarmAction(null))
    assertEquals(AlarmAction.UPDATE_RINGING, alarmAction(CallState.RINGING))
    assertEquals(AlarmAction.UPDATE_ANSWERED, alarmAction(CallState.ANSWERED))
  }

  @Test fun noticeLinkOpenOrExit() {
    assertEquals(incidentDeepLink("inc_2"), noticeLink("inc_2", null))
    assertEquals("scry://exit?incident=inc_2&pct=100", noticeLink("inc_2", 100))
  }

  @Test fun noticeHiddenWhileSameIncidentCalls() {
    assertTrue(shouldShowNotice(null))
    assertFalse(shouldShowNotice(CallState.RINGING))
    assertFalse(shouldShowNotice(CallState.ANSWERED))
  }

  @Test fun remainingRing() {
    assertEquals(45_000L, remainingRingMs(1_000, 1_000, 45_000))
    assertEquals(30_000L, remainingRingMs(1_000, 16_000, 45_000))
    assertEquals(1L, remainingRingMs(1_000, 99_000, 45_000)) // overdue: at least 1, not 0 (0 means "no timeout")
    assertEquals(45_000L, remainingRingMs(5_000, 1_000, 45_000)) // clock went backwards: not more than the full timeout
  }
}
