package dev.nightloom.scrynative

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import java.net.HttpURLConnection
import java.net.URL

/** Логотип токена для экрана звонка: фон, таймауты; при любом сбое колбэк не вызывается (остаётся символ). */
object LogoLoader {
  private const val TIMEOUT_MS = 4_000
  private const val MAX_BYTES = 2_000_000

  fun load(url: String?, onLoaded: (Bitmap) -> Unit) {
    if (!isLogoUrlAllowed(url)) return
    Thread {
      try {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = TIMEOUT_MS; c.readTimeout = TIMEOUT_MS; c.instanceFollowRedirects = false
        try {
          if (c.responseCode != 200 || c.contentLength > MAX_BYTES) return@Thread
          val bmp = c.inputStream.use { BitmapFactory.decodeStream(it) } ?: return@Thread
          Handler(Looper.getMainLooper()).post { onLoaded(bmp) }
        } finally { c.disconnect() }
      } catch (e: Exception) {
        android.util.Log.w("ScryLogo", e.javaClass.simpleName) // только класс (§11.3)
      }
    }.start()
  }
}
