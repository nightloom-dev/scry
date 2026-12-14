package dev.nightloom.scrynative

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.animation.PathInterpolator
import androidx.activity.OnBackPressedCallback
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

// «Назад» шторки: событие в JS, пока есть подписчик, иначе finish() (ADR-0009).
object OverlayBack {
  @Volatile var emit: (() -> Unit)? = null
}

// Въезд шторки из макета SheetLoading: s-sheet 360 мс, cubic-bezier(0.2, 0.8, 0.2, 1), снизу.
object SheetMotion {
  const val DURATION_MS = 360L
  const val X1 = 0.2f
  const val Y1 = 0.8f
  const val X2 = 0.2f
  const val Y2 = 1f
}

// Второй вход в тот же ReactHost, что и MainActivity (§4.5). Компонент ScryOverlay регистрирует JS.
class OverlayActivity : ReactActivity() {
  override fun getMainComponentName() = "ScryOverlay"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, true)

  override fun onCreate(savedInstanceState: Bundle?) {
    LaunchStore.set(this, intent)
    super.onCreate(null)
    showSkeleton()
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = back()
    })
    setResult(RESULT_CANCELED) // текст в исходном поле не меняем (§4.3.2)
  }

  // singleTask: повторное выделение при живой шторке приходит сюда (JS получает onLaunch).
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    LaunchStore.set(this, intent)
  }

  // Нативный скелет поверх RN-корня: у translucent-Activity нет starting window, а первый кадр ждёт RN (S8).
  // Снимаем, когда Fabric смонтировал первого ребёнка в корень RN (первый кадр RN), либо через 10 с.
  private fun showSkeleton() {
    val content = findViewById<ViewGroup>(android.R.id.content)
    val rn = content.getChildAt(0)
    val sk = layoutInflater.inflate(R.layout.scry_overlay_skeleton, content, false)
    content.addView(sk)
    val drop = object : Runnable {
      override fun run() { sk.removeCallbacks(this); content.removeView(sk); rn?.alpha = 1f }
    }
    sk.postDelayed(drop, 10_000)
    // Въезд шторки (макет SheetLoading, s-sheet) делает скелет: JS-лист стоит на месте с первого кадра (scry-edi.11).
    // Reduced motion / анимации выключены → сразу конечное состояние. Скелет не снимаем, пока въезд не закончился.
    var sliding = false
    var rnReady = false
    fun tryDrop() { if (rnReady && !sliding) sk.post(drop) }
    if (ScryUi.motionOk(this)) {
      val sheet = sk.findViewById<View>(R.id.scry_skeleton_sheet)
      sheet.translationY = sheet.layoutParams.height.toFloat() // 100% листа (высота из scry_overlay_skeleton.xml)
      rn?.alpha = 0f // тёплый старт: RN-кадр раньше конца въезда не показывает JS-лист под скелетом
      sliding = true
      sheet.animate().translationY(0f)
        .setDuration(SheetMotion.DURATION_MS)
        .setInterpolator(PathInterpolator(SheetMotion.X1, SheetMotion.Y1, SheetMotion.X2, SheetMotion.Y2))
        .withEndAction { sliding = false; tryDrop() }
        .start()
    }
    sk.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        if (rn is ViewGroup && rn.childCount > 0) {
          sk.viewTreeObserver.removeOnPreDrawListener(this)
          rnReady = true // после отрисовки кадра RN: скелет уходит на следующем (и после въезда)
          tryDrop()
        }
        return true
      }
    })
  }

  // Payload живёт, пока жива шторка (общий процесс: следующий вход не должен увидеть старый текст).
  // Гасим только свой: при быстром повторном Scan onDestroy старой шторки не трёт свежий payload.
  private fun back() { OverlayBack.emit?.invoke() ?: finish() }

  // Без predictive back клавиша идёт в onBackPressed, а ReactActivity шлёт её в общий JS-рантайм (стек MainActivity).
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() = back()

  override fun onDestroy() {
    if (isFinishing) LaunchStore.release(this)
    super.onDestroy()
  }
}
