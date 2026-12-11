package dev.nightloom.scrynative

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Скелет §4.2: методы возвращают пустые значения, события объявлены, но не шлются.
class ScryNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScryNative")

    // Тело события Expo — всегда объект: onLaunch = LaunchPayload, onPushToken = { token: String }.
    Events("onLaunch", "onPushToken")

    AsyncFunction("getLaunchPayload") { null as Map<String, Any?>? }
    Function("finishOverlay") { }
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
    AsyncFunction("alarmTest") { _: Map<String, Any?>? -> }
    AsyncFunction("pushGetToken") { "" }
    AsyncFunction("setSession") { _: Map<String, Any?> -> }
  }
}
