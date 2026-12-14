package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BubbleLogicTest {
  private val base = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1"
  private fun m(i: Int) = base + i
  private fun pin(mint: String, level: String? = null, inc: Int = 0) = mapOf("mint" to mint, "level" to level, "incidentLevel" to inc)

  @Test fun limitsToFiveAndDedupes() {
    val raw = (1..8).map { pin(m(it)) } + pin(m(1))
    val out = BubbleLogic.normalize(raw)
    assertEquals((1..5).map(::m), out.map { it.mint })
  }

  @Test fun dropsInvalid() {
    val out = BubbleLogic.normalize(listOf(mapOf("level" to "CLEAN"), pin(""), pin("short"), pin(m(1), "DANGER", 2)))
    assertEquals(1, out.size)
    assertEquals(2, out[0].incidentLevel)
  }

  @Test fun toneByLevel() {
    val set = listOf("CLEAN", "CAUTION", "DANGER").map(::levelTone).toSet()
    assertEquals(3, set.size)
    assertEquals(LevelTone.NONE, levelTone(null))
    assertEquals(LevelTone.NONE, levelTone("garbage"))
    assertFalse(set.contains(LevelTone.NONE))
  }

  @Test fun initialAndTokenName() {
    assertEquals("Q", BubbleLogic.initial(BubblePin("x", null, 0, "quill")))
    assertEquals("Q", BubbleLogic.initial(BubblePin("x", null, 0, "\$quill")))
    assertEquals("A", BubbleLogic.initial(BubblePin("abcdef", null, 0)))
    assertEquals("\$QUILL", BubbleLogic.tokenName(BubblePin("x", null, 0, "quill")))
    assertEquals("\$QUILL", BubbleLogic.tokenName(BubblePin("x", null, 0, "\$QUILL")))
    assertEquals("ABCD", BubbleLogic.tokenName(BubblePin("abcdef", null, 0, " ")))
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

  @Test fun incidentHasStaticTone() {
    assertEquals(null, BubbleLogic.incidentTone(BubblePin("m", null, 0)))
    assertEquals(LevelTone.CAUTION, BubbleLogic.incidentTone(BubblePin("m", null, 1)))
    assertEquals(LevelTone.DANGER, BubbleLogic.incidentTone(BubblePin("m", null, 2)))
    assertEquals(LevelTone.DANGER, BubbleLogic.incidentTone(BubblePin("m", null, 3)))
  }
}
