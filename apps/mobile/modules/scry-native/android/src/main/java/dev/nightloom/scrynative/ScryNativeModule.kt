package dev.nightloom.scrynative

import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// §4.2: реализованы getLaunchPayload, finishOverlay, recognizeText, alarmTest, permissions, setSession, pushGetToken, bubble; остальное — заглушки.
class ScryNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScryNative")

    // Тело события Expo — всегда объект: onLaunch = LaunchPayload, onPushToken = { token: String }.
    Events("onLaunch", "onOverlayBack", "onPushToken", "onBubble")

    // Подписчик JS включает перехват «назад» в OverlayActivity (ADR-0009); без него шторка закрывается сама.
    OnStartObserving("onOverlayBack") { OverlayBack.emit = { sendEvent("onOverlayBack", mapOf<String, Any?>()) } }
    OnStopObserving("onOverlayBack") { OverlayBack.emit = null }

    OnCreate {
      LaunchStore.emit = { sendEvent("onLaunch", it) }
      ScryMessagingService.onToken = { sendEvent("onPushToken", mapOf("token" to it)) }
      BubbleStore.emit = { sendEvent("onBubble", it) }
    }
    OnDestroy {
      LaunchStore.emit = null
      OverlayBack.emit = null
      ScryMessagingService.onToken = null
      BubbleStore.emit = null
    }

    // ponytail: awaitPending блокирует очередь AsyncFunction рантайма (в т.ч. SecureStore) до 15 с; апгрейд — AsyncFunction с Promise, resolve из publish.
    AsyncFunction("getLaunchPayload") { LaunchStore.awaitPending(); LaunchStore.payload }
    // Закрывает шторку; фокус возвращается в исходное приложение (возврат в вызывающее приложение).
    Function("finishOverlay") { (appContext.currentActivity as? OverlayActivity)?.finish() }
    AsyncFunction("recognizeText") { uri: String -> Ocr.recognize(appContext.reactContext ?: error("no context"), uri) }
    AsyncFunction("shareImage") { fileUri: String, opts: Map<String, Any?>? ->
      ShareImage.share(appContext.reactContext ?: error("no context"), appContext.currentActivity, fileUri, opts?.get("title") as? String, opts?.get("text") as? String)
    }
    AsyncFunction("permissionsStatus") { Permissions.statusAll(appContext.reactContext ?: error("no context")) }
    // tile: промис резолвится из колбэка requestAddTileService (после записи флага), иначе JS перечитает статус раньше.
    AsyncFunction("permissionsRequest") { kind: String, promise: Promise ->
      val a = appContext.currentActivity ?: throw IllegalStateException("no activity")
      if (kind == "tile") Permissions.requestTile(a) { promise.resolve(null) } else {
        Permissions.request(a, kind)
        promise.resolve(null)
      }
    }
    // Пузырь (§4.3.4). show без права overlay отклоняет промис; update на скрытом пузыре молчит.
    AsyncFunction("bubbleShow") { pins: List<Map<String, Any?>> ->
      val c = appContext.reactContext ?: error("no context")
      check(Build.VERSION.SDK_INT >= 26) { "bubble requires API 26" }
      check(Permissions.isGranted(c, "overlay") == true) { "overlay permission not granted" }
      BubbleStore.pins = BubbleLogic.normalize(pins)
      BubbleService.show(c)
    }
    AsyncFunction("bubbleUpdate") { pins: List<Map<String, Any?>> ->
      BubbleStore.pins = BubbleLogic.normalize(pins)
      BubbleStore.onChange?.invoke()
    }
    AsyncFunction("bubbleHide") { BubbleService.hide(appContext.reactContext ?: error("no context")) }
    AsyncFunction("alarmTest") { payload: Map<String, Any?>? ->
      val ctx = appContext.reactContext ?: error("no context")
      // Тексты тестовой тревоги — из ресурсов (en/ru), если JS их не передал.
      val withText = withTestDefaults(payload, mapOf(
        "tts" to ctx.getString(R.string.scry_rp_test_tts),
        "reason" to ctx.getString(R.string.scry_rp_test_reason),
        "statusText" to ctx.getString(R.string.scry_rp_test_status),
      ))
      AlarmController.ring(ctx, AlarmPayload.fromMap(withText))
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
