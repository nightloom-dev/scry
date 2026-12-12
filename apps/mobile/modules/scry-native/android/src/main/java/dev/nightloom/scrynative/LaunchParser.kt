package dev.nightloom.scrynative

/** Поля Intent, нужные разбору (без android-классов: функция чистая и гоняется в JUnit). */
data class IntentData(
  val action: String?,
  val mimeType: String? = null,
  val dataUri: String? = null, // VIEW: scry://…
  val text: String? = null, // EXTRA_TEXT / EXTRA_PROCESS_TEXT
  val streams: List<String> = emptyList(), // content:// из EXTRA_STREAM / ClipData
  val origin: String? = null, // extra scry_origin: "bubble" — тап по пузырю; "tile"/"clipboard" — буфер (PROCESS_TEXT) (§4.2 LaunchSource)
)

// §4.3.2, §4.3.3, §4.3.5: Intent → LaunchPayload (форма §4.2); null — вход не наш.
object LaunchParser {
  val BASE58_ADDR = Regex("[1-9A-HJ-NP-Za-km-z]{32,44}")
  private val SYMBOL = Regex("[A-Za-z][A-Za-z0-9]{1,14}")
  private val XRAY_LINK = Regex("^scry://xray/(token|wallet|ticker)/([^/?#]+)/?(?:[?#].*)?$")

  /** copy(uri, тип из интента): content:// → file:// в cacheDir или null (не картинка, слишком большая, нет доступа). */
  fun parse(d: IntentData, copy: (uri: String, declaredType: String?) -> String?): Map<String, Any?>? = when (d.action) {
    "android.intent.action.PROCESS_TEXT" -> mapOf("source" to ClipboardLogic.source(d.origin), "text" to d.text)
    "android.intent.action.SEND", "android.intent.action.SEND_MULTIPLE" -> share(d, copy)
    "android.intent.action.VIEW" -> d.dataUri?.let { deeplink(it)?.let { p -> if (d.origin == "bubble") p + ("source" to "bubble") else p } }
    else -> null
  }

  // SEND_MULTIPLE: payload несёт одну картинку (LaunchPayload.imageUri) — берём первую, что удалось скопировать.
  private fun share(d: IntentData, copy: (uri: String, declaredType: String?) -> String?): Map<String, Any?>? {
    // Только content://: file:// от чужого приложения мог бы указать на приватные файлы SCRY.
    val image = d.streams.filter { it.startsWith("content://") }.firstNotNullOfOrNull { copy(it, d.mimeType) }
    return when {
      image != null -> mapOf("source" to "share_image", "imageUri" to image, "text" to d.text)
      d.text != null -> mapOf("source" to "share_text", "text" to d.text)
      else -> null
    }
  }

  // xray/token/{mint}, xray/wallet/{address}, xray/ticker/{symbol} → сразу X-Ray; incident/drill — дело MainActivity.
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
