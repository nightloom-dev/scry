package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RedPhoneLogicTest {
  private fun payload(vararg kv: Pair<String, String>) = AlarmPayload.fromMap(mapOf(*kv))

  @Test fun toneByLevel() {
    assertEquals(RedPhoneTone.RED, redPhoneTone(payload("level" to "3")))
    assertEquals(RedPhoneTone.DARK, redPhoneTone(payload("level" to "2")))
    assertEquals(RedPhoneTone.DARK, redPhoneTone(payload("level" to "1")))
    assertEquals(RedPhoneTone.RED, redPhoneTone(AlarmPayload.fromMap(null))) // the test alarm is level 3
  }

  @Test fun glyphByStatus() {
    assertEquals(StatusGlyph.DIAMOND, statusGlyph(payload("status" to "auto_executed")))
    assertEquals(StatusGlyph.TRIANGLE, statusGlyph(payload("status" to "manual_needed")))
  }

  @Test fun statusSplit() {
    assertEquals("Auto-exit executed in 1.4 s" to "saved \$16", splitStatus("Auto-exit executed in 1.4 s · saved \$16"))
    assertEquals("Manual exit needed" to null, splitStatus("Manual exit needed"))
    assertEquals("A" to null, splitStatus("A · "))
  }

  @Test fun labels() {
    assertEquals("\$TARN", tickerLabel("TARN"))
    assertEquals("\$TARN", tickerLabel("\$TARN"))
    assertEquals("\$TARN · Liquidity was pulled · Data: CoinGecko", notificationText(AlarmPayload.fromMap(mapOf("incidentId" to "i", "symbol" to "TARN", "reason" to "Liquidity was pulled")), "Data: CoinGecko"))
    val missed = AlarmPayload.fromMap(mapOf("symbol" to "TARN", "statusText" to "Auto-exit executed in 1.4 s · saved \$16"))
    assertEquals("\$TARN · Auto-exit executed in 1.4 s, saved \$16 · Data: CoinGecko", missedText(missed, "Data: CoinGecko"))
    assertEquals("scry://incident/a%20b%2Fc", incidentDeepLink("a b/c"))
    assertTrue(isLocalTest("test-1") && !isLocalTest("inc-1"))
    assertEquals("T", avatarLetter("\$tarn"))
    assertEquals("?", avatarLetter(""))
    assertEquals("4mQd…t2Ze", shortMint("4mQdAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAt2Ze"))
    assertEquals("short", shortMint("short"))
  }

  @Test fun timerFormat() {
    assertEquals("T+00:00", formatRingTimer(0))
    assertEquals("T+00:10", formatRingTimer(10))
    assertEquals("T+01:05", formatRingTimer(65))
    assertEquals("00:10", formatRingTimer(10, call = true))
    assertEquals("T+00:00", formatRingTimer(-3))
    assertEquals("T+99:59", formatRingTimer(1_000_000))
  }

  @Test fun voiceBarTimings() {
    assertEquals(listOf(0L, 210L, 420L, 140L, 350L, 70L, 280L, 0L, 210L, 420L), (0..9).map { voiceBarDelayMs(it) })
    assertEquals(listOf(600L, 840L, 1080L, 720L, 960L, 600L), (0..5).map { voiceBarDurationMs(it) })
  }

  @Test fun blinkIsStep() {
    assertEquals(0f, blinkFraction(0.49f), 0f)
    assertEquals(1f, blinkFraction(0.5f), 0f)
    assertEquals(1f, blinkFraction(1f), 0f)
  }

  @Test fun elapsedFromWallClock() {
    assertEquals(0, elapsedSeconds(1_000, 1_999))
    assertEquals(1, elapsedSeconds(1_000, 2_000))
    assertEquals(65, elapsedSeconds(0, 65_500))
    assertEquals(0, elapsedSeconds(5_000, 1_000)) // clock went backwards: not negative
  }

  @Test fun fortyVoiceBars() {
    assertEquals(40, VOICE_BAR_COUNT)
  }

  @Test fun onlyLocalTestIsTest() {
    assertEquals(AnsweredLayout.TEST, answeredLayout(AlarmPayload.fromMap(mapOf("incidentId" to "test-1", "drill" to "1"))))
    // A Drill with a server id is the live flow
    assertEquals(AnsweredLayout.EXIT_PRIMARY, answeredLayout(AlarmPayload.fromMap(mapOf("incidentId" to "inc_7", "drill" to "1", "status" to "manual_needed"))))
    assertEquals(AnsweredLayout.EXIT_PRIMARY, answeredLayout(AlarmPayload.fromMap(mapOf("incidentId" to "inc_7", "drill" to "0"))))
  }

  @Test fun autoExecutedMakesExitSecondary() {
    assertEquals(AnsweredLayout.EXIT_SECONDARY, answeredLayout(AlarmPayload.fromMap(mapOf("incidentId" to "inc_8", "status" to "auto_executed"))))
  }

  @Test fun drillMarkerOnlyForServerDrill() {
    assertTrue(showDrillMarker(AlarmPayload.fromMap(mapOf("incidentId" to "inc_9", "drill" to "1"))))
    assertFalse(showDrillMarker(AlarmPayload.fromMap(mapOf("incidentId" to "test-1", "drill" to "1"))))
    assertFalse(showDrillMarker(AlarmPayload.fromMap(mapOf("incidentId" to "inc_9", "drill" to "0"))))
  }

  @Test fun timerTicksOnSecondBoundaries() {
    assertEquals(1000L, nextTickDelayMs(5_000, 5_000))
    assertEquals(1L, nextTickDelayMs(5_000, 5_999))
    assertEquals(1000L, nextTickDelayMs(5_000, 6_000))
    assertEquals(1000L, nextTickDelayMs(5_000, 1_000)) // clock went backwards
  }

  @Test fun motionOffWhenEitherScaleIsZero() {
    assertTrue(motionAllowed(1f, 1f))
    assertTrue(motionAllowed(0.5f, 2f))
    assertFalse(motionAllowed(0f, 1f))
    assertFalse(motionAllowed(1f, 0f))
  }

  @Test fun testCardDefaultsFromStrings() {
    val d = mapOf("statusText" to "Test call · positions untouched", "reason" to "Test alarm")
    val out = withTestDefaults(mapOf("statusText" to "", "reason" to "Custom", "level" to "2"), d)
    assertEquals("Test call · positions untouched", out["statusText"])
    assertEquals("Custom", out["reason"])
    assertEquals("2", out["level"])
    assertEquals("Test call · positions untouched", withTestDefaults(null, d)["statusText"])
    assertEquals("Test call", splitStatus(AlarmPayload.fromMap(out).statusText).first)
  }
}
