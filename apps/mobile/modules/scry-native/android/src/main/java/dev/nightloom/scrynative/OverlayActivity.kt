package dev.nightloom.scrynative

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import androidx.activity.OnBackPressedCallback
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

// «Назад» шторки: событие в JS, пока есть подписчик, иначе finish() (ADR-0009).
object OverlayBack {
  @Volatile var emit: (() -> Unit)? = null
}

// Второй вход в тот же ReactHost, что и MainActivity (§4.5). Компонент ScryOverlay регистрирует JS.
class OverlayActivity : ReactActivity() {
  private var skeleton: View? = null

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
    skeleton = sk
    val drop = Runnable { content.removeView(sk); skeleton = null }
    sk.postDelayed(drop, 10_000)
    sk.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        if (rn is ViewGroup && rn.childCount > 0) {
          sk.viewTreeObserver.removeOnPreDrawListener(this)
          sk.post(drop) // после отрисовки кадра RN: скелет уходит на следующем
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
    if (isFinishing && LaunchStore.owner === this) { LaunchStore.payload = null; LaunchStore.owner = null }
    super.onDestroy()
  }
}
