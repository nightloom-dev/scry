package dev.nightloom.scrynative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import java.io.File
import java.lang.ref.WeakReference
import java.util.UUID

// Последний payload входа + канал событий к модулю (шторка может открыться до старта JS).
object LaunchStore {
  const val MAX_IMAGE_BYTES = 10 * 1024 * 1024
  private const val STALE_MS = 60 * 60 * 1000L

  const val ACTION_ASSIST = "dev.nightloom.scrynative.action.ASSIST"

  @Volatile var payload: Map<String, Any?>? = null
  /** Передача из сессии ассистента (тот же процесс) в OverlayActivity: только в памяти, забирается один раз. */
  @Volatile var pendingAssist: Map<String, Any?>? = null
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null
  /** Activity, чей payload лежит в [payload]: шторка гасит в onDestroy только свой ([release]). Слабая ссылка: без утечки. */
  @Volatile private var owner: WeakReference<Activity>? = null
  @Volatile private var pending: Thread? = null
  private var pendingFor: WeakReference<Activity>? = null
  private var gen = 0 // под монитором объекта: устаревшая копия не публикуется

  /**
   * Разбирает вход. Текст/deeplink — сразу; картинка (content://) копируется в фоне: грант на URI живёт, пока жива
   * Activity, а openInputStream облачного фото ходит в сеть — в главном потоке это задержка скелета и ANR.
   * Готовый payload уходит в [emit] (addLaunchListener); [awaitPending] ждёт копию для getLaunchPayload.
   */
  @Synchronized
  fun set(activity: Activity, intent: Intent) {
    if (intent.action == ACTION_ASSIST) {
      pendingAssist?.let {
        pendingAssist = null
        gen++
        pending = null
        publish(WeakReference(activity), it, gen)
      }
      return
    }
    val data = toData(intent)
    val ref = WeakReference(activity)
    if (data.streams.any { it.startsWith("content://") }) {
      val g = ++gen
      val ctx = activity.applicationContext // не Activity: поток не держит её; грант по UID приложения
      pendingFor = ref
      pending = Thread {
        LaunchParser.parse(data) { uri, type -> copyToCache(ctx, uri, type) }?.let { publish(ref, it, g) }
      }.also { it.start() }
    } else {
      LaunchParser.parse(data) { _, _ -> null }?.let {
        gen++ // новый вход обесценивает копию, что ещё идёт
        pending = null // getLaunchPayload не должен ждать заведомо устаревшую копию
        publish(ref, it, gen)
      }
    }
  }

  /**
   * Ждёт фоновую копию (вызывать не из главного потока; join вне монитора).
   * ponytail: блокирует очередь AsyncFunction всего рантайма (в т.ч. SecureStore) до 15 с; апгрейд — AsyncFunction с Promise, resolve из publish.
   */
  fun awaitPending() { pending?.join(15_000) }

  @Synchronized
  private fun publish(ref: WeakReference<Activity>, p: Map<String, Any?>, g: Int) {
    val a = ref.get()
    if (g != gen || a == null || a.isDestroyed) { // шторку закрыли или пришёл новый вход, пока копировали
      deleteCopy(p)
      return
    }
    owner = ref
    payload = p
    emit?.invoke(p)
  }

  /** onDestroy шторки: гасит payload, только если он её (быстрый повторный Scan не трёт свежий), и отменяет её копию. */
  @Synchronized
  fun release(activity: Activity) {
    if (pendingFor?.get() === activity) gen++
    if (ownsPayload(owner?.get()?.takeUnless { it.isDestroyed }, activity)) {
      payload?.let(::deleteCopy) // OCR уже удалил файл, если успел; иначе чистим сами
      payload = null
      owner = null
    }
  }

  /** Владелец уничтожен (isDestroyed) или собран GC (пересоздание по конфигу, копия не удалась) = владельца нет: payload устарел, release его чистит. */
  internal fun ownsPayload(owner: Any?, who: Any): Boolean = owner == null || owner === who

  private fun deleteCopy(p: Map<String, Any?>) {
    (p["imageUri"] as? String)?.removePrefix("file://")?.let { File(it).delete() }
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
      origin = i.getStringExtra("scry_origin"),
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
