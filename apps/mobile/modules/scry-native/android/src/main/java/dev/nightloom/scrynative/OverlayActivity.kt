package dev.nightloom.scrynative

import android.content.Intent
import android.os.Bundle
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

// Второй вход в тот же ReactHost, что и MainActivity (§4.5). Компонент ScryOverlay регистрирует JS.
class OverlayActivity : ReactActivity() {
  private var own: Map<String, Any?>? = null

  override fun getMainComponentName() = "ScryOverlay"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, true)

  override fun onCreate(savedInstanceState: Bundle?) {
    own = LaunchStore.set(this, intent)
    super.onCreate(null)
    setResult(RESULT_CANCELED) // текст в исходном поле не меняем (§4.3.2)
  }

  // singleTask: повторное выделение при живой шторке приходит сюда (JS получает onLaunch).
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    own = LaunchStore.set(this, intent) ?: own
  }

  // Payload живёт, пока жива шторка (общий процесс: следующий вход не должен увидеть старый текст).
  // Гасим только свой: при быстром повторном Scan onDestroy старой шторки не трёт свежий payload.
  override fun onDestroy() {
    if (isFinishing && LaunchStore.payload === own) LaunchStore.payload = null
    super.onDestroy()
  }
}
