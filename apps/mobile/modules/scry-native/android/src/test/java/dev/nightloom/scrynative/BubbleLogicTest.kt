package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BubbleLogicTest {
  private fun pin(mint: String, level: String? = null, inc: Int = 0) = mapOf("mint" to mint, "level" to level, "incidentLevel" to inc)

  @Test fun limitsToFiveAndDedupes() {
    val raw = (1..8).map { pin("m$it") } + pin("m1")
    val out = BubbleLogic.normalize(raw)
    assertEquals(listOf("m1", "m2", "m3", "m4", "m5"), out.map { it.mint })
  }

  @Test fun dropsInvalid() {
    val out = BubbleLogic.normalize(listOf(mapOf("level" to "CLEAN"), pin(""), pin("ok", "DANGER", 2)))
    assertEquals(1, out.size)
    assertEquals(2, out[0].incidentLevel)
  }

  @Test fun ringColorByLevel() {
    val set = listOf("CLEAN", "CAUTION", "DANGER").map(BubbleLogic::ringColor).toSet()
    assertEquals(3, set.size)
    assertEquals(BubbleLogic.GREY, BubbleLogic.ringColor(null))
    assertFalse(set.contains(BubbleLogic.GREY))
  }

  @Test fun pulseFromIncidentLevel() {
    assertFalse(BubbleLogic.pulses(BubblePin("a", null, 0)))
    assertTrue(BubbleLogic.pulses(BubblePin("a", null, 1)))
  }

  @Test fun labelAndLink() {
    assertEquals("BONK", BubbleLogic.label(BubblePin("x", null, 0, "bonk")))
    assertEquals("ABCD", BubbleLogic.label(BubblePin("abcdef", null, 0)))
    assertEquals("scry://xray/token/M", BubbleLogic.xrayLink("M"))
  }

  @Test fun clampKeepsOnScreen() {
    assertEquals(Pair(0, 0), BubbleLogic.clamp(-5, -9, 50, 50, 1000, 2000))
    assertEquals(Pair(950, 1950), BubbleLogic.clamp(5000, 5000, 50, 50, 1000, 2000))
  }
}
