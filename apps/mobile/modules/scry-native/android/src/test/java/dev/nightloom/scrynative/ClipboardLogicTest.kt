package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Test

class ClipboardLogicTest {
  private val mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  private val other = "So11111111111111111111111111111111111111112"

  @Test fun entityInClipboardOpensText() {
    assertEquals(ClipboardLogic.Action.OpenText(mint), ClipboardLogic.decide(mint, null))
    // an entity in the clipboard beats the bubble token
    assertEquals(ClipboardLogic.Action.OpenText("\$BONK"), ClipboardLogic.decide("\$BONK", other))
  }

  @Test fun emptyClipboard() {
    assertEquals(ClipboardLogic.Action.Empty, ClipboardLogic.decide(null, null))
    assertEquals(ClipboardLogic.Action.Empty, ClipboardLogic.decide("  \n", null))
  }

  @Test fun bubbleFallsBackToItsToken() {
    assertEquals(ClipboardLogic.Action.OpenToken(other), ClipboardLogic.decide(null, other))
    assertEquals(ClipboardLogic.Action.OpenToken(other), ClipboardLogic.decide("hello there", other))
  }

  @Test fun textWithoutEntities() {
    assertEquals(ClipboardLogic.Action.NoEntities, ClipboardLogic.decide("hello there", null))
  }

  @Test fun hugeTextIsCut() {
    val a = ClipboardLogic.decide(mint + " " + "x".repeat(ClipboardLogic.MAX_TEXT * 2), null) as ClipboardLogic.Action.OpenText
    assertEquals(ClipboardLogic.MAX_TEXT, a.text.length)
  }

  @Test fun sourceOnlyKnownOrigins() {
    assertEquals("tile", ClipboardLogic.source("tile"))
    assertEquals("clipboard", ClipboardLogic.source("clipboard"))
    assertEquals("process_text", ClipboardLogic.source(null))
    assertEquals("process_text", ClipboardLogic.source("bubble"))
  }
}
