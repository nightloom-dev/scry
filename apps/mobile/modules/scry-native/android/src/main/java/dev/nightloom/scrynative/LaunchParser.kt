package dev.nightloom.scrynative

/** Intent fields needed for parsing (no android classes: the function is pure and runs in JUnit). */
data class IntentData(
  val action: String?,
  val mimeType: String? = null,
  val dataUri: String? = null, // VIEW: scry://…
  val text: String? = null, // EXTRA_TEXT / EXTRA_PROCESS_TEXT
  val streams: List<String> = emptyList(), // content:// from EXTRA_STREAM / ClipData
  val origin: String? = null, // extra scry_origin: "bubble" is a tap on the bubble; "tile"/"clipboard" is the clipboard (PROCESS_TEXT)
)

// Intent → LaunchPayload; null means the entry is not ours.
object LaunchParser {
  val BASE58_ADDR = Regex("[1-9A-HJ-NP-Za-km-z]{32,44}")
  private val SYMBOL = Regex("[A-Za-z][A-Za-z0-9]{1,14}")
  private val XRAY_LINK = Regex("^scry://xray/(token|wallet|ticker)/([^/?#]+)/?(?:[?#].*)?$")

  /** copy(uri, intent type): content:// → file:// in cacheDir, or null (not an image, too large, no access). */
  fun parse(d: IntentData, copy: (uri: String, declaredType: String?) -> String?): Map<String, Any?>? = when (d.action) {
    "android.intent.action.PROCESS_TEXT" -> mapOf("source" to ClipboardLogic.source(d.origin), "text" to d.text)
    "android.intent.action.SEND", "android.intent.action.SEND_MULTIPLE" -> share(d, copy)
    "android.intent.action.VIEW" -> d.dataUri?.let { deeplink(it)?.let { p -> if (d.origin == "bubble") p + ("source" to "bubble") else p } }
    else -> null
  }

  // SEND_MULTIPLE: the payload carries one image (LaunchPayload.imageUri); take the first one that copied.
  private fun share(d: IntentData, copy: (uri: String, declaredType: String?) -> String?): Map<String, Any?>? {
    // content:// only: file:// from another app could point at private SCRY files.
    val image = d.streams.filter { it.startsWith("content://") }.firstNotNullOfOrNull { copy(it, d.mimeType) }
    return when {
      image != null -> mapOf("source" to "share_image", "imageUri" to image, "text" to d.text)
      d.text != null -> mapOf("source" to "share_text", "text" to d.text)
      else -> null
    }
  }

  // xray/token/{mint}, xray/wallet/{address}, xray/ticker/{symbol} go straight to X-Ray; incident/drill are MainActivity's job.
  private fun deeplink(uri: String): Map<String, Any?>? {
    val (kind, arg) = XRAY_LINK.matchEntire(uri)?.destructured ?: return null
    val entity = when {
      kind == "ticker" && SYMBOL.matches(arg) -> mapOf("kind" to "ticker", "symbol" to arg)
      kind != "ticker" && BASE58_ADDR.matches(arg) -> mapOf("kind" to "address", "value" to arg)
      else -> return null
    }
    return mapOf("source" to "deeplink", "entity" to entity)
  }
}
