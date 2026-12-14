package dev.nightloom.scrynative

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File

// recognizeText: ML Kit v2 bundled, downscale to 1600 px, the file is deleted after OCR.
// Logs get only the exception class, never text or URI.
object Ocr {
  const val MAX_SIDE = 1600
  const val MAX_PIXELS = 100_000_000L

  /** Size after downscale: long side <= [max], aspect kept; smaller images are not stretched. */
  fun targetSize(w: Int, h: Int, max: Int = MAX_SIDE): Pair<Int, Int> {
    val long = maxOf(w, h)
    if (long <= max) return w to h
    val k = max.toDouble() / long
    return maxOf(1, Math.round(w * k).toInt()) to maxOf(1, Math.round(h * k).toInt())
  }

  /** Power of two for inSampleSize: decode no smaller than the target (saves memory on big photos). */
  fun sampleSize(w: Int, h: Int, max: Int = MAX_SIDE): Int {
    var s = 1
    while (maxOf(w, h) / (s * 2) >= max) s *= 2
    return s
  }

  /** Delete only our own copy: a file directly in [cacheDir] named scry-share-*; touch nothing else. */
  fun isOwnCopy(cacheDir: File, f: File): Boolean =
    f.name.startsWith("scry-share-") && f.canonicalFile.parentFile == cacheDir.canonicalFile

  /**
      * OCR of a ready Bitmap (assistant screenshot, no file on disk). [w]x[h] is the original size for bounds,
      * used when [src] was already decoded with inSampleSize. [src] is not recycled: the caller owns it. Blocks: background thread only.
   */
  fun recognizeBitmap(src: Bitmap, w: Int = src.width, h: Int = src.height): List<Map<String, Any?>> {
    val (tw, th) = targetSize(w, h)
    val soft = if (Build.VERSION.SDK_INT >= 26 && src.config == Bitmap.Config.HARDWARE) src.copy(Bitmap.Config.ARGB_8888, false) else src
    val bmp = if (soft.width == tw && soft.height == th) soft else Bitmap.createScaledBitmap(soft, tw, th, true)
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0)), 5, java.util.concurrent.TimeUnit.SECONDS)
      val kx = w.toFloat() / bmp.width
      val ky = h.toFloat() / bmp.height
      return text.textBlocks.map { b ->
        val r = b.boundingBox
        mapOf(
          "text" to b.text,
          "bounds" to (r?.let { listOf((r.left * kx).toInt(), (r.top * ky).toInt(), (r.right * kx).toInt(), (r.bottom * ky).toInt()) } ?: listOf(0, 0, 0, 0)),
        )
      }
    } finally {
      recognizer.close()
      if (bmp !== src) bmp.recycle()
      if (soft !== src && soft !== bmp) soft.recycle()
    }
  }

  fun recognize(ctx: Context, uriStr: String): List<Map<String, Any?>> {
    val uri = Uri.parse(uriStr)
    try {
      val open = { ctx.contentResolver.openInputStream(uri) ?: error("cannot open") }
      val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      open().use { BitmapFactory.decodeStream(it, null, opts) }
      val (w, h) = opts.outWidth to opts.outHeight
      require(w > 0 && h > 0 && w.toLong() * h <= MAX_PIXELS) { "not an image or too large" }
      opts.inJustDecodeBounds = false
      opts.inSampleSize = sampleSize(w, h)
      val decoded = open().use { BitmapFactory.decodeStream(it, null, opts) } ?: error("decode failed")
      try {
        return recognizeBitmap(decoded, w, h)
      } finally {
        decoded.recycle()
      }
    } catch (e: Exception) {
      android.util.Log.w("ScryOcr", "ocr failed: ${e.javaClass.simpleName}")
      throw e
    } finally {
      if (uri.scheme == "file") uri.path?.let { File(it).let { f -> if (isOwnCopy(ctx.cacheDir, f)) f.delete() } }
    }
  }
}
