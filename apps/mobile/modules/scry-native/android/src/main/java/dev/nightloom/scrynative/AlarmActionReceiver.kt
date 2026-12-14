package dev.nightloom.scrynative

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** "Decline" button on the call notification. */
class AlarmActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra("incidentId") ?: return
    AlarmController.resolve(context, id)
    val pending = goAsync()
    val app = context.applicationContext
    Thread {
      try {
        IncidentAck.post(app, id, "decline")
      } finally {
        pending.finish()
      }
    }.start()
  }
}
