package dev.nightloom.scrynative

import android.content.Intent

// Последний payload входа + канал событий к модулю (шторка может открыться до старта JS).
object LaunchStore {
  @Volatile var payload: Map<String, Any?>? = null
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null

  fun set(intent: Intent) {
    val p = parse(intent) ?: return
    payload = p
    emit?.invoke(p)
  }

  private fun parse(i: Intent): Map<String, Any?>? = when (i.action) {
    Intent.ACTION_PROCESS_TEXT ->
      mapOf("source" to "process_text", "text" to i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString())
    Intent.ACTION_SEND ->
      mapOf("source" to "share_text", "text" to i.getStringExtra(Intent.EXTRA_TEXT))
    else -> null
  }
}
