package dev.nightloom.scrynative

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/** FCM without JS. data `type=alarm` → Red Phone, `notice` → a notification without a call (ADR-0022); only the exception class is logged. */
class ScryMessagingService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    if (message.data["type"] == WidgetLogic.PUSH_TYPE) {
      val d = WidgetLogic.fromPush(message.data, System.currentTimeMillis())
      if (d == null) {
        android.util.Log.w("ScryFcm", "widget push rejected")
      } else {
        try {
          ScryWidgetProvider.push(applicationContext, d)
        } catch (e: Exception) {
          android.util.Log.w("ScryFcm", "widget update failed: ${e.javaClass.name}")
        }
      }
      return
    }
    if (message.data["type"] == NoticePayload.TYPE) {
      val n = NoticePayload.fromPush(message.data)
      if (n == null) {
        android.util.Log.w("ScryFcm", "notice push rejected")
      } else {
        try {
          NoticeNotifier.post(applicationContext, n)
        } catch (e: Exception) {
          android.util.Log.w("ScryFcm", "notice failed: ${e.javaClass.name}")
        }
      }
      return
    }
    val p = AlarmPayload.fromPush(message.data)
    if (p == null) {
      if (message.data["type"] == "alarm") android.util.Log.w("ScryFcm", "alarm push rejected")
      return
    }
    try {
      AlarmController.ring(applicationContext, p)
    } catch (e: Exception) {
      android.util.Log.w("ScryFcm", "ring failed: ${e.javaClass.name}")
    }
  }

  override fun onNewToken(token: String) {
    onToken?.invoke(token)
  }

  companion object {
    /** Set by the module while JS is alive; otherwise JS gets the new token via getToken. */
    @Volatile var onToken: ((String) -> Unit)? = null

    /** Without google-services.json FirebaseApp is not initialized: a clear error instead of a crash. */
    fun token(ctx: Context, ok: (String) -> Unit, fail: (Exception) -> Unit) {
      if (FirebaseApp.getApps(ctx).isEmpty()) {
        return fail(IllegalStateException("FCM disabled: google-services.json is missing (A-18)"))
      }
      FirebaseMessaging.getInstance().token
        .addOnSuccessListener(ok)
        .addOnFailureListener(fail)
    }
  }
}
