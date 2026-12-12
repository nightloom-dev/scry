package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlarmPayloadTest {
  @Test fun parsesFcmData() {
    val p = AlarmPayload.fromMap(mapOf("incidentId" to "i1", "symbol" to "BONK", "status" to "auto_executed", "drill" to "0", "logoUrl" to ""))
    assertEquals("i1", p.incidentId)
    assertEquals("BONK", p.symbol)
    assertTrue(p.autoExecuted)
    assertFalse(p.drill)
    assertEquals(null, p.logoUrl)
  }

  @Test fun emptyMapGetsTestDefaults() {
    val p = AlarmPayload.fromMap(null, nowMs = 5)
    assertEquals("test-5", p.incidentId)
    assertEquals("manual_needed", p.status)
    assertTrue(p.drill)
  }

  @Test fun extrasRoundTrip() {
    val p = AlarmPayload.fromMap(mapOf("incidentId" to "x", "reason" to "r", "tts" to "t", "level" to "2"))
    assertEquals(p, AlarmPayload.fromMap(p.toExtras()))
  }

  @Test fun logoUrlHttpsOnly() {
    assertTrue(isLogoUrlAllowed("https://x.io/a.png"))
    assertTrue(!isLogoUrlAllowed("http://x.io/a.png"))
    assertTrue(!isLogoUrlAllowed("file:///etc/passwd"))
    assertTrue(!isLogoUrlAllowed(null))
    assertTrue(!isLogoUrlAllowed("https://"))
  }

  @Test fun deepLink() {
    assertEquals("scry://exit?incident=abc&pct=50", exitDeepLink("abc", 50))
    assertEquals("scry://exit?incident=a%26b%3D1&pct=100", exitDeepLink("a&b=1", 100))
  }
}
