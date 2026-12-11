package dev.nightloom.scrynative

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** «Отбой» из уведомления звонка. */
class AlarmActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    intent.getStringExtra("incidentId")?.let { AlarmController.resolve(context, it) }
  }
}
