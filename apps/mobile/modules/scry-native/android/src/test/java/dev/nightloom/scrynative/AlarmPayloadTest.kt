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

  @Test fun pushRequiresAlarmTypeAndAllFields() {
    val d = mapOf("type" to "alarm", "incidentId" to "i1", "level" to "3", "mint" to "M", "symbol" to "S", "reason" to "r",
      "status" to "manual_needed", "statusText" to "st", "tts" to "t", "drill" to "0")
    assertEquals("i1", AlarmPayload.fromPush(d)?.incidentId)
    assertFalse(AlarmPayload.fromPush(d)!!.drill)
    assertEquals(null, AlarmPayload.fromPush(d + ("type" to "widget")))
    assertEquals(null, AlarmPayload.fromPush(d - "tts"))
    assertEquals(null, AlarmPayload.fromPush(emptyMap()))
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

  @Test fun logoUrlOnlyCoinGeckoHttps() {
    assertTrue(isLogoUrlAllowed("https://coin-images.coingecko.com/coins/1/a.png"))
    assertTrue(isLogoUrlAllowed("https://coingecko.com/a.png"))
    assertTrue(isLogoUrlAllowed("https://assets.geckoterminal.com/a.png"))
    assertTrue(!isLogoUrlAllowed("http://assets.coingecko.com/a.png"))
    assertTrue(!isLogoUrlAllowed("https://x.io/a.png"))
    assertTrue(!isLogoUrlAllowed("https://coingecko.com.evil.io/a.png"))
    assertTrue(!isLogoUrlAllowed("https://evilcoingecko.com/a.png"))
    assertTrue(!isLogoUrlAllowed("https:///a.png"))
    assertTrue(!isLogoUrlAllowed("file:///etc/passwd"))
    assertTrue(!isLogoUrlAllowed(null))
  }

  @Test fun logoSampleSize() {
    assertEquals(1, logoSampleSize(100, 100, 160))
    assertEquals(1, logoSampleSize(160, 160, 160))
    assertEquals(4, logoSampleSize(800, 900, 160))
    assertEquals(null, logoSampleSize(0, 10, 160))
    assertEquals(null, logoSampleSize(4097, 10, 160))
    assertEquals(null, logoSampleSize(-1, -1, 160))
    assertEquals(16, logoSampleSize(4096, 4096, 160))
  }

  @Test fun deepLink() {
    assertEquals("scry://exit?incident=abc&pct=50", exitDeepLink("abc", 50))
    assertEquals("scry://exit?incident=a%26b%3D1&pct=100", exitDeepLink("a&b=1", 100))
  }
}
