package dev.nightloom.scrynative

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import java.io.File
import java.util.UUID

// Последний payload входа + канал событий к модулю (шторка может открыться до старта JS).
object LaunchStore {
  const val MAX_IMAGE_BYTES = 10 * 1024 * 1024
  private const val STALE_MS = 60 * 60 * 1000L

  @Volatile var payload: Map<String, Any?>? = null
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null

  /** Возвращает свой payload входа: шторка гасит в onDestroy только его, а не более свежий. */
  fun set(context: Context, intent: Intent): Map<String, Any?>? {
    // Грант на content-URI живёт, пока жива Activity — копируем сразу, синхронно, до первого кадра шторки.
    // ponytail: копия ≤10 МБ в главном потоке; вынести в поток, если шторка заметно залипает.
    val p = LaunchParser.parse(toData(intent)) { uri, type -> copyToCache(context, uri, type) } ?: return null
    payload = p
    emit?.invoke(p)
    return p
  }

  @Suppress("DEPRECATION")
  private fun toData(i: Intent): IntentData {
    val tiramisu = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
    val streams = buildList<Uri> {
      if (i.action == Intent.ACTION_SEND_MULTIPLE) {
        (if (tiramisu) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM))?.let(::addAll)
      } else {
        (if (tiramisu) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let(::add)
      }
      if (isEmpty()) i.clipData?.let { c -> for (n in 0 until c.itemCount) c.getItemAt(n).uri?.let(::add) }
    }.map { it.toString() }
    return IntentData(
      action = i.action,
      mimeType = i.type,
      dataUri = i.dataString,
      text = (i.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT) ?: i.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString(),
      streams = streams,
    )
  }

  /** content:// → file://cacheDir/scry-share-<uuid>.jpg; не-картинка и >10 МБ отбрасываются. Файл удаляет OCR (AC-3). */
  private fun copyToCache(context: Context, uri: String, declaredType: String?): String? {
    val u = Uri.parse(uri)
    val cr = context.contentResolver
    // getType бывает null у части провайдеров — тогда верим типу из интента.
    if ((cr.getType(u) ?: declaredType)?.startsWith("image/") != true) {
      android.util.Log.w("ScryLaunch", "share skipped: not an image")
      return null
    }
    val dir = context.cacheDir
    val now = System.currentTimeMillis()
    dir.listFiles { f -> f.name.startsWith("scry-share-") && now - f.lastModified() > STALE_MS }?.forEach { it.delete() }
    val out = File(dir, "scry-share-${UUID.randomUUID()}.jpg")
    return try {
      cr.openInputStream(u)?.use { ins ->
        out.outputStream().use { os ->
          val buf = ByteArray(16 * 1024)
          var total = 0
          while (true) {
            val n = ins.read(buf)
            if (n < 0) break
            total += n
            if (total > MAX_IMAGE_BYTES) { out.delete(); return null }
            os.write(buf, 0, n)
          }
        }
        "file://${out.absolutePath}"
      }
    } catch (e: Exception) { // SecurityException (нет доступа), IOException
      android.util.Log.w("ScryLaunch", "share copy failed: ${e.javaClass.simpleName}") // без URI и содержимого (§11.3)
      out.delete()
      null
    }
  }
}
