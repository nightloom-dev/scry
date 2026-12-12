package dev.nightloom.scrynative

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// §4.2: реализованы getLaunchPayload, finishOverlay, recognizeText, alarmTest, permissions, setSession, pushGetToken; остальное — заглушки.
class ScryNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScryNative")

    // Тело события Expo — всегда объект: onLaunch = LaunchPayload, onPushToken = { token: String }.
    Events("onLaunch", "onOverlayBack", "onPushToken")

    // Подписчик JS включает перехват «назад» в OverlayActivity (ADR-0009); без него шторка закрывается сама.
    OnStartObserving("onOverlayBack") { OverlayBack.emit = { sendEvent("onOverlayBack", mapOf<String, Any?>()) } }
    OnStopObserving("onOverlayBack") { OverlayBack.emit = null }

    OnCreate {
      LaunchStore.emit = { sendEvent("onLaunch", it) }
      ScryMessagingService.onToken = { sendEvent("onPushToken", mapOf("token" to it)) }
    }
    OnDestroy {
      LaunchStore.emit = null
      OverlayBack.emit = null
      ScryMessagingService.onToken = null
    }

    // ponytail: awaitPending блокирует очередь AsyncFunction рантайма (в т.ч. SecureStore) до 15 с; апгрейд — AsyncFunction с Promise, resolve из publish.
    AsyncFunction("getLaunchPayload") { LaunchStore.awaitPending(); LaunchStore.payload }
    // Закрывает шторку; фокус возвращается в исходное приложение (возврат в вызывающее приложение).
    Function("finishOverlay") { (appContext.currentActivity as? OverlayActivity)?.finish() }
    AsyncFunction("recognizeText") { uri: String -> Ocr.recognize(appContext.reactContext ?: error("no context"), uri) }
    AsyncFunction("permissionsStatus") { Permissions.statusAll(appContext.reactContext ?: error("no context")) }
    AsyncFunction("permissionsRequest") { kind: String ->
      Permissions.request(appContext.currentActivity ?: throw IllegalStateException("no activity"), kind)
    }
    AsyncFunction("bubbleShow") { _: List<Map<String, Any?>> -> }
    AsyncFunction("bubbleUpdate") { _: List<Map<String, Any?>> -> }
    AsyncFunction("bubbleHide") { }
    AsyncFunction("alarmTest") { payload: Map<String, Any?>? ->
      AlarmController.ring(appContext.reactContext ?: error("no context"), AlarmPayload.fromMap(payload))
    }
    AsyncFunction("pushGetToken") { promise: Promise ->
      ScryMessagingService.token(appContext.reactContext ?: error("no context"), promise::resolve) {
        promise.reject("ERR_PUSH", it.message, it)
      }
    }
    AsyncFunction("setSession") { s: Map<String, Any?> ->
      SessionStore.save(
        appContext.reactContext ?: error("no context"),
        Session(s["apiBase"] as String, s["installToken"] as String, s["jwt"] as String?, s["locale"] as String),
      )
    }
  }
}
