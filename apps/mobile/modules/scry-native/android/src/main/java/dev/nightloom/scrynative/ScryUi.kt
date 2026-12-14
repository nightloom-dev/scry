package dev.nightloom.scrynative

import android.content.Context
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.Drawable

/** Тон вердикта для нативных поверхностей (пузырь, чипы): цвет из `@color/scry_*` + форма значка, не только цветом. */
enum class LevelTone { CLEAN, CAUTION, DANGER, NONE }

fun levelTone(level: String?): LevelTone = when (level) {
  "CLEAN" -> LevelTone.CLEAN
  "CAUTION" -> LevelTone.CAUTION
  "DANGER" -> LevelTone.DANGER
  else -> LevelTone.NONE // ещё не проверен / нет ответа
}

fun LevelTone.colorRes(): Int = when (this) {
  LevelTone.CLEAN -> R.color.scry_clean
  LevelTone.CAUTION -> R.color.scry_caution
  LevelTone.DANGER -> R.color.scry_danger
  LevelTone.NONE -> R.color.scry_ink_muted
}

fun LevelTone.labelRes(): Int = when (this) {
  LevelTone.CLEAN -> R.string.scry_chip_clean
  LevelTone.CAUTION -> R.string.scry_chip_caution
  LevelTone.DANGER -> R.string.scry_chip_danger
  LevelTone.NONE -> R.string.scry_chip_unknown
}

/** Reduced motion: любая из шкал (аниматоры — нативные; переходы — Reanimated) равна 0 → без анимаций. */
fun motionAllowed(animatorScale: Float, transitionScale: Float) = animatorScale != 0f && transitionScale != 0f

// Общие помощники дизайна v2 для нативных экранов (шрифты Geist из assets).
object ScryUi {
  /** Reduced motion → анимации макета не играем, сразу конечное состояние. */
  fun motionOk(c: Context): Boolean {
    val r = c.contentResolver
    val g = android.provider.Settings.Global.getFloat(r, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
    val t = android.provider.Settings.Global.getFloat(r, android.provider.Settings.Global.TRANSITION_ANIMATION_SCALE, 1f)
    // areAnimatorsEnabled: OEM-энергосбережение обнуляет шкалу только для процесса
    return motionAllowed(g, t) && (android.os.Build.VERSION.SDK_INT < 26 || android.animation.ValueAnimator.areAnimatorsEnabled())
  }

  fun font(c: Context, file: String, fallback: Typeface): Typeface =
    try { Typeface.createFromAsset(c.assets, "fonts/$file") } catch (e: Exception) { fallback } // шрифтов нет → системный

  fun semi(c: Context) = font(c, "Geist-SemiBold.ttf", Typeface.create(Typeface.DEFAULT, Typeface.BOLD))
  fun regular(c: Context) = font(c, "Geist-Regular.ttf", Typeface.DEFAULT)
  fun mono(c: Context) = font(c, "GeistMono-Medium.ttf", Typeface.MONOSPACE)
}

/** Значок статуса из макетов: круг (чисто), треугольник (внимание), квадрат (опасно), кольцо (нет вердикта). */
class ToneBadge(private val tone: LevelTone, color: Int) : Drawable() {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
  private val path = Path()

  override fun draw(c: Canvas) {
    val b = bounds
    val s = minOf(b.width(), b.height()).toFloat()
    val cx = b.exactCenterX()
    val cy = b.exactCenterY()
    val l = cx - s / 2
    val t = cy - s / 2
    when (tone) {
      LevelTone.CLEAN -> { paint.style = Paint.Style.FILL; c.drawCircle(cx, cy, s / 2, paint) }
      LevelTone.CAUTION -> {
        paint.style = Paint.Style.FILL
        path.reset(); path.moveTo(cx, t); path.lineTo(l + s, t + s); path.lineTo(l, t + s); path.close()
        c.drawPath(path, paint)
      }
      LevelTone.DANGER -> { paint.style = Paint.Style.FILL; c.drawRect(l, t, l + s, t + s, paint) }
      LevelTone.NONE -> {
        paint.style = Paint.Style.STROKE; paint.strokeWidth = s * 0.2f
        c.drawCircle(cx, cy, s * 0.4f, paint)
      }
    }
  }

  override fun setAlpha(alpha: Int) { paint.alpha = alpha }
  override fun setColorFilter(cf: ColorFilter?) { paint.colorFilter = cf }
  @Deprecated("Deprecated in Java")
  override fun getOpacity() = PixelFormat.TRANSLUCENT
}
