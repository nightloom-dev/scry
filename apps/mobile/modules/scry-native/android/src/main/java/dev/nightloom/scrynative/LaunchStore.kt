package dev.nightloom.scrynative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import java.io.File
import java.lang.ref.WeakReference
import java.util.UUID

// Last entry payload + event channel to the module (the sheet can open before JS starts).
object LaunchStore {
  const val MAX_IMAGE_BYTES = 10 * 1024 * 1024
  private const val STALE_MS = 60 * 60 * 1000L

  const val ACTION_ASSIST = "dev.nightloom.scrynative.action.ASSIST"

  @Volatile var payload: Map<String, Any?>? = null
  /** Handoff from the assistant session (same process) to OverlayActivity: in memory only, taken once. */
  @Volatile var pendingAssist: Map<String, Any?>? = null
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null
  /** Activity whose payload is in [payload]: the sheet clears only its own in onDestroy ([release]). Weak reference: no leak. */
  @Volatile private var owner: WeakReference<Activity>? = null
  @Volatile private var pending: Thread? = null
  private var pendingFor: WeakReference<Activity>? = null
  private var gen = 0 // guarded by the object monitor: a stale copy is not published

  /**
   * Parses an entry. Text/deeplink immediately; an image (content://) is copied in the background: the URI grant lives as long as
   * the Activity, and openInputStream of a cloud photo hits the network, which on the main thread delays the skeleton and risks an ANR.
   * The ready payload goes to [emit] (addLaunchListener); [awaitPending] waits for the copy for getLaunchPayload.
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
      val ctx = activity.applicationContext // not the Activity: the thread does not hold it; the grant is by the app UID
      pendingFor = ref
      pending = Thread {
        LaunchParser.parse(data) { uri, type -> copyToCache(ctx, uri, type) }?.let { publish(ref, it, g) }
      }.also { it.start() }
    } else {
      LaunchParser.parse(data) { _, _ -> null }?.let {
        gen++ // a new entry invalidates a copy still in flight
        pending = null // getLaunchPayload must not wait for a copy that is already stale
        publish(ref, it, gen)
      }
    }
  }

  /**
   * Waits for the background copy (call off the main thread; join outside the monitor).
   * Limitation: blocks the whole runtime's AsyncFunction queue (including SecureStore) for up to 15 s; upgrade: an AsyncFunction with a Promise, resolved from publish.
   */
  fun awaitPending() { pending?.join(15_000) }

  @Synchronized
  private fun publish(ref: WeakReference<Activity>, p: Map<String, Any?>, g: Int) {
    val a = ref.get()
    if (g != gen || a == null || a.isDestroyed) { // the sheet was closed or a new entry arrived while copying
      deleteCopy(p)
      return
    }
    owner = ref
    payload = p
    emit?.invoke(p)
  }

  /** Sheet onDestroy: clears the payload only if it is its own (a quick repeated Scan does not wipe a fresh one) and cancels its copy. */
  @Synchronized
  fun release(activity: Activity) {
    if (pendingFor?.get() === activity) gen++
    if (ownsPayload(owner?.get()?.takeUnless { it.isDestroyed }, activity)) {
      payload?.let(::deleteCopy) // OCR already deleted the file if it got to it; otherwise we clean up
      payload = null
      owner = null
    }
  }

  /** Owner destroyed (isDestroyed) or GC-collected (config recreation, copy failed) = no owner: the payload is stale and release clears it. */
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

  /** content:// → file://cacheDir/scry-share-<uuid>.jpg; non-images and files over 10 MB are dropped. OCR deletes the file. */
  private fun copyToCache(context: Context, uri: String, declaredType: String?): String? {
    val u = Uri.parse(uri)
    val cr = context.contentResolver
    // getType is null for some providers: then trust the type from the intent.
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
    } catch (e: Exception) { // SecurityException (no access), IOException
      android.util.Log.w("ScryLaunch", "share copy failed: ${e.javaClass.simpleName}") // no URI or content
      out.delete()
      null
    }
  }
}
