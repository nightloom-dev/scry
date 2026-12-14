package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LaunchParserTest {
  @Test fun bubbleTapKeepsEntityButMarksSource() {
    val p = LaunchParser.parse(IntentData("android.intent.action.VIEW", dataUri = "scry://xray/token/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", origin = "bubble")) { _, _ -> null }!!
    assertEquals("bubble", p["source"])
    assertEquals(mapOf("kind" to "address", "value" to "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"), p["entity"])
  }

  private val mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  private val noCopy: (String, String?) -> String? = { _, _ -> error("copy не должна вызываться") }
  private val cp: (String, String?) -> String? = { u, t -> if (u.endsWith("bad") || t?.startsWith("image/") != true) null else "file:///cache/${u.substringAfterLast('/')}.jpg" }

  @Test fun processText() {
    val p = LaunchParser.parse(IntentData("android.intent.action.PROCESS_TEXT", "text/plain", text = "BONK"), noCopy)
    assertEquals(mapOf("source" to "process_text", "text" to "BONK"), p)
  }

  @Test fun clipboardAndTileOriginsMarkSource() {
    for (o in listOf("tile", "clipboard")) {
      val p = LaunchParser.parse(IntentData("android.intent.action.PROCESS_TEXT", "text/plain", text = "BONK", origin = o), noCopy)
      assertEquals(mapOf("source" to o, "text" to "BONK"), p)
    }
  }

  @Test fun shareText() {
    val p = LaunchParser.parse(IntentData("android.intent.action.SEND", "text/plain", text = mint), noCopy)
    assertEquals(mapOf("source" to "share_text", "text" to mint), p)
  }

  @Test fun shareImageCopiesAndKeepsCaption() {
    val p = LaunchParser.parse(IntentData("android.intent.action.SEND", "image/png", text = "look", streams = listOf("content://m/1")), cp)
    assertEquals(mapOf("source" to "share_image", "imageUri" to "file:///cache/1.jpg", "text" to "look"), p)
  }

  @Test fun shareImageCopyFailsFallsBackToText() {
    val p = LaunchParser.parse(IntentData("android.intent.action.SEND", "image/png", text = "t", streams = listOf("content://m/bad")), cp)
    assertEquals(mapOf("source" to "share_text", "text" to "t"), p)
  }

  @Test fun shareImageCopyFailsNoText() {
    assertNull(LaunchParser.parse(IntentData("android.intent.action.SEND", "image/png", streams = listOf("content://m/bad")), cp))
  }

  @Test fun fileSchemeStreamIsRejected() {
    val p = LaunchParser.parse(IntentData("android.intent.action.SEND", "image/png", streams = listOf("file:///data/data/dev.nightloom.scry/x")), cp)
    assertNull(p)
  }

  @Test fun multipleTakesFirstCopyable() {
    val p = LaunchParser.parse(IntentData("android.intent.action.SEND_MULTIPLE", "image/*", streams = listOf("content://m/bad", "content://m/2", "content://m/3")), cp)
    assertEquals("file:///cache/2.jpg", p?.get("imageUri"))
    assertEquals("share_image", p?.get("source"))
  }

  @Test fun viewTokenWalletTicker() {
    val addr = mapOf("source" to "deeplink", "entity" to mapOf("kind" to "address", "value" to mint))
    assertEquals(addr, LaunchParser.parse(IntentData("android.intent.action.VIEW", dataUri = "scry://xray/token/$mint"), noCopy))
    assertEquals(addr, LaunchParser.parse(IntentData("android.intent.action.VIEW", dataUri = "scry://xray/wallet/$mint?x=1"), noCopy))
    assertEquals(
      mapOf("source" to "deeplink", "entity" to mapOf("kind" to "ticker", "symbol" to "BONK")),
      LaunchParser.parse(IntentData("android.intent.action.VIEW", dataUri = "scry://xray/ticker/BONK"), noCopy),
    )
  }

  @Test fun viewForeignOrBrokenIsNull() {
    for (u in listOf("scry://xray/rwa/NVDA", "scry://xray/rwa/$mint", "scry://incident/42", "scry://drill", "scry://xray/token/notamint", "scry://xray/ticker/1", "https://xray/token/$mint", "scry://xray/token/")) {
      assertNull(u, LaunchParser.parse(IntentData("android.intent.action.VIEW", dataUri = u), noCopy))
    }
    assertNull(LaunchParser.parse(IntentData("android.intent.action.VIEW"), noCopy))
  }

  @Test fun garbageIntent() {
    assertNull(LaunchParser.parse(IntentData(null), noCopy))
    assertNull(LaunchParser.parse(IntentData("android.intent.action.MAIN"), noCopy))
    assertNull(LaunchParser.parse(IntentData("android.intent.action.SEND", "text/plain"), noCopy))
  }
}
