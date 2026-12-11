package dev.nightloom.scrynative

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// §4.2: часть методов — заглушки (пустые значения); getLaunchPayload, finishOverlay, alarmTest реализованы.
class ScryNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScryNative")

    // Тело события Expo — всегда объект: onLaunch = LaunchPayload, onPushToken = { token: String }.
    Events("onLaunch", "onPushToken")

    OnCreate { LaunchStore.emit = { sendEvent("onLaunch", it) } }
    OnDestroy { LaunchStore.emit = null }

    AsyncFunction("getLaunchPayload") { LaunchStore.payload }
    // Закрывает шторку; фокус возвращается в исходное приложение (возврат в вызывающее приложение).
    Function("finishOverlay") { (appContext.currentActivity as? OverlayActivity)?.finish() }
    AsyncFunction("recognizeText") { _: String -> emptyList<Map<String, Any?>>() }
    AsyncFunction("permissionsStatus") {
      mapOf(
        "notifications" to "unavailable",
        "overlay" to "unavailable",
        "fullScreenIntent" to "unavailable",
        "dnd" to "unavailable",
        "batteryOptimization" to "unavailable",
        "assistant" to "unavailable",
      )
    }
    AsyncFunction("permissionsRequest") { _: String -> }
    AsyncFunction("bubbleShow") { _: List<Map<String, Any?>> -> }
    AsyncFunction("bubbleUpdate") { _: List<Map<String, Any?>> -> }
    AsyncFunction("bubbleHide") { }
    AsyncFunction("alarmTest") { payload: Map<String, Any?>? ->
      AlarmController.ring(appContext.reactContext ?: error("no context"), AlarmPayload.fromMap(payload))
    }
    AsyncFunction("pushGetToken") { "" }
    AsyncFunction("setSession") { _: Map<String, Any?> -> }
  }
}
