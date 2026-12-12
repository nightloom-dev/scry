package dev.nightloom.scrynative

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

/** Логотип токена для экрана звонка: фон, лимиты байт/размера/времени; при любом сбое колбэк не вызывается (остаётся символ). */
object LogoLoader {
  private const val TIMEOUT_MS = 4_000
  private const val DEADLINE_MS = 8_000L
  private const val MAX_BYTES = 2_000_000

  fun load(url: String?, targetPx: Int, onLoaded: (Bitmap) -> Unit) {
    if (!isLogoUrlAllowed(url)) return
    Thread {
      // Throwable: OOM — Error, иначе он убил бы процесс вместе с Red Phone (как IncidentAck.post).
      runCatching {
        val bmp = fetch(url!!, targetPx) ?: return@runCatching
        Handler(Looper.getMainLooper()).post { onLoaded(bmp) }
      }.onFailure { android.util.Log.w("ScryLogo", it.javaClass.simpleName) } // только класс (§11.3)
    }.start()
  }

  private fun fetch(url: String, targetPx: Int): Bitmap? {
    val c = URL(url).openConnection() as HttpURLConnection
    try {
      c.connectTimeout = TIMEOUT_MS; c.readTimeout = TIMEOUT_MS; c.instanceFollowRedirects = false
      if (c.responseCode != 200) return null
      val deadline = SystemClock.elapsedRealtime() + DEADLINE_MS
      val out = ByteArrayOutputStream()
      val buf = ByteArray(8192)
      c.inputStream.use { i ->
        while (true) {
          val n = i.read(buf)
          if (n < 0) break
          out.write(buf, 0, n)
          if (out.size() > MAX_BYTES || SystemClock.elapsedRealtime() > deadline) return null
        }
      }
      val bytes = out.toByteArray()
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
      val sample = logoSampleSize(bounds.outWidth, bounds.outHeight, targetPx) ?: return null
      return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
    } finally { c.disconnect() }
  }
}
