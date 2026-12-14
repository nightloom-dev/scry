package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AssistScreenTest {
  private val mint = "So11111111111111111111111111111111111111112"
  private fun leaf(t: String?, inputType: Int = 0, visible: Boolean = true) = AssistNode(text = t, inputType = inputType, visible = visible, width = 10, height = 5)
  private fun payload(roots: List<AssistNode>, pkg: String?, now: Long): Map<String, Any?> {
    val t = AssistScreen.collect(roots)
    return AssistScreen.payloadOf(t, pkg, now, AssistScreen.located(t).singleOrNull()?.ref)
  }
  private fun texts(vararg n: AssistNode) = AssistScreen.collect(n.toList()).map { it["text"] }

  @Test fun nestedTextsInTraversalOrder() {
    val root = AssistNode(children = listOf(leaf("a"), AssistNode(children = listOf(leaf("b"), leaf("c"))), leaf("d")))
    assertEquals(listOf("a", "b", "c", "d"), texts(root))
  }

  @Test fun skipsEmptyBlankAndNull() = assertEquals(listOf("x"), texts(leaf(null), leaf(""), leaf("  "), leaf(" x ")))

  @Test fun skipsHiddenSubtree() {
    val hidden = AssistNode(visible = false, children = listOf(leaf("secret")))
    assertEquals(listOf("shown"), texts(hidden, leaf("shown")))
  }

  @Test fun skipsPasswordFields() {
    assertEquals(
      listOf("login", "https://x.y"),
      texts(
        leaf("login"),
        leaf("hunter2", 0x1 or 0x80), // text password
        leaf("hunter3", 0x1 or 0xe0), // web password
        leaf("hunter4", 0x1 or 0x90), // visible password
        leaf("https://x.y", 0x1 or 0x10), // a URI is not a password, kept
        leaf("1234", 0x2 or 0x10), // numeric password
      ),
    )
    assertFalse(AssistScreen.isPassword(0x1)) // plain text
    assertFalse(AssistScreen.isPassword(0x2)) // plain number
    assertFalse(AssistScreen.isPassword(0))
  }

  @Test fun boundsAreAbsoluteWithParentScroll() {
    val child = AssistNode(text = "t", left = 5, top = 7, width = 20, height = 10)
    val parent = AssistNode(left = 100, top = 200, scrollY = 50, children = listOf(child))
    assertEquals(listOf(105, 157, 125, 167), AssistScreen.collect(listOf(parent)).single()["bounds"])
  }

  @Test fun oneEntityGoesIntoPayloadEntity() {
    val p = payload(listOf(AssistNode(children = listOf(leaf("hello"), leaf("mint $mint")))), "org.telegram", 42L)
    assertEquals("assist", p["source"])
    assertEquals(mapOf("kind" to "address", "value" to mint), p["entity"])
    val screen = p["screen"] as Map<*, *>
    assertEquals("org.telegram", screen["packageName"])
    assertEquals(42L, screen["capturedAt"])
    assertEquals(2, (screen["texts"] as List<*>).size)
  }

  @Test fun postTimeIsNotAnEntity() {
    val p = payload(listOf(leaf("\$BONK posted 5m ago")), null, 0L)
    assertEquals(mapOf("kind" to "ticker", "symbol" to "BONK"), p["entity"])
  }

  @Test fun severalEntitiesLeaveChoiceToOverlay() {
    val p = payload(listOf(leaf("\$BONK and \$WIF")), null, 0L)
    assertNull(p["entity"])
    assertEquals(1, ((p["screen"] as Map<*, *>)["texts"] as List<*>).size)
  }

  @Test fun emptyScreenGivesEmptyTexts() { // FLAG_SECURE: structure is empty or null, so the sheet shows a hint
    val p = payload(emptyList(), null, 1L)
    assertNull(p["entity"])
    assertTrue(((p["screen"] as Map<*, *>)["texts"] as List<*>).isEmpty())
  }

  @Test fun passwordTextNeverReachesEntities() {
    val p = payload(listOf(leaf(mint, 0x1 or 0x80)), null, 0L)
    assertNull(p["entity"])
  }

  @Test fun ocrCandidateUsesFirstVariantAsValue() {
    val cand = mint.replaceFirst("1", "l") // 'l' is not in base58, so an OCR candidate
    val p = payload(listOf(leaf("CA $cand")), null, 0L)
    val e = p["entity"] as Map<*, *>
    assertEquals("address", e["kind"])
    assertTrue(EntityGrammar.isBase58Pubkey(e["value"] as String))
  }
}
