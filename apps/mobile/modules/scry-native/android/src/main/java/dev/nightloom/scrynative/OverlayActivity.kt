package dev.nightloom.scrynative

import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

// Второй вход в тот же ReactHost, что и MainActivity (§4.5). Компонент ScryOverlay регистрирует JS.
class OverlayActivity : ReactActivity() {
  override fun getMainComponentName() = "ScryOverlay"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, true)

  override fun onCreate(savedInstanceState: Bundle?) {
    Log.i("SCRY_S8", "native onCreate t=${System.currentTimeMillis()}")
    LaunchStore.set(intent)
    super.onCreate(null)
    setResult(RESULT_CANCELED) // текст в исходном поле не меняем (§4.3.2)
  }

  // singleTask: повторное выделение при живой шторке приходит сюда (JS получает onLaunch).
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    LaunchStore.set(intent)
  }
}
