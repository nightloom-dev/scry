package dev.nightloom.scrynative

import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScryNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ScryNative")

    // The Expo event body is always an object: onLaunch = LaunchPayload, onPushToken = { token: String }.
    Events("onLaunch", "onOverlayBack", "onPushToken", "onBubble")

    // A JS subscriber enables back interception in OverlayActivity (ADR-0009); without one the sheet closes itself.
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

    // Limitation: awaitPending blocks the runtime's AsyncFunction queue (including SecureStore) for up to 15 s; upgrade: an AsyncFunction with a Promise, resolved from publish.
    AsyncFunction("getLaunchPayload") { LaunchStore.awaitPending(); LaunchStore.payload }
    // Closes the sheet; focus returns to the original app.
    Function("finishOverlay") { (appContext.currentActivity as? OverlayActivity)?.finish() }
    AsyncFunction("recognizeText") { uri: String -> Ocr.recognize(appContext.reactContext ?: error("no context"), uri) }
    AsyncFunction("shareImage") { fileUri: String, opts: Map<String, Any?>? ->
      ShareImage.share(appContext.reactContext ?: error("no context"), appContext.currentActivity, fileUri, opts?.get("title") as? String, opts?.get("text") as? String)
    }
    AsyncFunction("permissionsStatus") { Permissions.statusAll(appContext.reactContext ?: error("no context")) }
    // tile: the promise resolves from the requestAddTileService callback (after the flag is written), otherwise JS would re-read the status too early.
    AsyncFunction("permissionsRequest") { kind: String, promise: Promise ->
      val a = appContext.currentActivity ?: throw IllegalStateException("no activity")
      if (kind == "tile") Permissions.requestTile(a) { promise.resolve(null) } else {
        Permissions.request(a, kind)
        promise.resolve(null)
      }
    }
    // Bubble. show without the overlay permission rejects the promise; update on a hidden bubble is silent.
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
      // Test alarm texts come from the string resources if JS did not pass them.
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
