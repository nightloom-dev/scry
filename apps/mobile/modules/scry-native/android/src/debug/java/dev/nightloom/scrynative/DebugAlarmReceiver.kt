package dev.nightloom.scrynative

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class DebugAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val ex = intent.extras
    AlarmController.ring(context, AlarmPayload.fromMap(ex?.keySet()?.associateWith { ex.get(it) }))
  }
}
