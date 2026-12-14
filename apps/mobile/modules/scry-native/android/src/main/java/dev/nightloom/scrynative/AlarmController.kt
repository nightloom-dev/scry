package dev.nightloom.scrynative

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap

/** Shared alarm path: `alarm.test` and FirebaseMessagingService both call [ring]. */
object AlarmController {
  const val CHANNEL = "scry_red_phone"
  const val TIMEOUT_MS = 45_000L
  const val EXTRA_ANSWER = "answer"
  const val ACTION_DISMISS = "dev.nightloom.scrynative.ALARM_DISMISS"
  private const val MISSED_CHANNEL = "scry_missed_call"
  private const val MISSED_OFFSET = 1_000_000
  private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  private val main by lazy { Handler(Looper.getMainLooper()) }

  // Limitation: the timer lives in the process; if the system kills it before 45 s no missed-call notification appears. Use AlarmManager if that matters.
  private val pending = ConcurrentHashMap<String, Runnable>()

  fun notificationId(incidentId: String) = callNotificationId(incidentId)

  private class Call(@Volatile var payload: AlarmPayload, val startMs: Long, @Volatile var state: CallState)

  // Limitation: call state is in process memory; a killed process forgets it, so a repeated alarm rings again.
  private val calls = ConcurrentHashMap<String, Call>()
  private val listeners = ConcurrentHashMap<String, (AlarmPayload) -> Unit>()

  /** Call state per incident; null means no call. */
  fun callState(incidentId: String): CallState? = calls[incidentId]?.state

  /** An open call screen receives the update from a repeated alarm for the same incident (main thread). */
  fun attach(incidentId: String, onUpdate: (AlarmPayload) -> Unit) { listeners[incidentId] = onUpdate }

  fun detach(incidentId: String, cb: (AlarmPayload) -> Unit) { listeners.remove(incidentId, cb) }

  /** Screen closed without Dismiss/Exit (e.g. by the system): an answered call no longer blocks a new alarm. */
  @Synchronized fun forgetAnswered(incidentId: String) {
    if (calls[incidentId]?.state == CallState.ANSWERED) calls.remove(incidentId)
  }

  /** User answered: the missed-call timer and notification are cleared; new alarms for the incident only update the screen. */
  @Synchronized fun answered(ctx: Context, p: AlarmPayload) {
    pending.remove(p.incidentId)?.let(main::removeCallbacks)
    ctx.getSystemService(NotificationManager::class.java).cancel(notificationId(p.incidentId))
    calls[p.incidentId] = Call(p, System.currentTimeMillis(), CallState.ANSWERED)
  }

  @Synchronized fun ring(ctx: Context, p: AlarmPayload) {
    val nm = ctx.getSystemService(NotificationManager::class.java)
    ensureChannels(ctx, nm)
    NoticeNotifier.cancel(ctx, p.incidentId) // an alarm clears the notice for the same incident (ADR-0022)
    val now = System.currentTimeMillis()
    val call = calls[p.incidentId]
    val action = alarmAction(call?.state)
    if (call != null) call.payload = p
    when (action) {
      AlarmAction.RING -> {
        calls[p.incidentId] = Call(p, now, CallState.RINGING)
        post(ctx, nm, p, update = false, timeoutMs = TIMEOUT_MS)
        val timer = Runnable { miss(ctx, calls[p.incidentId]?.payload ?: p) }
        pending.put(p.incidentId, timer)?.let(main::removeCallbacks)
        main.postDelayed(timer, TIMEOUT_MS)
      }
      // No second ring: the notification updates without a repeated alert and without extending the missed-call timer.
      AlarmAction.UPDATE_RINGING -> post(ctx, nm, p, update = true, timeoutMs = remainingRingMs(call!!.startMs, now, TIMEOUT_MS))
      AlarmAction.UPDATE_ANSWERED -> Unit
    }
    if (action != AlarmAction.RING) listeners[p.incidentId]?.let { cb -> main.post { cb(p) } }
  }

  private fun post(ctx: Context, nm: NotificationManager, p: AlarmPayload, update: Boolean, timeoutMs: Long) {
    val open = Intent(ctx, IncomingAlarmActivity::class.java).apply {
      p.toExtras().forEach { (k, v) -> putExtra(k, v) }
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val id = notificationId(p.incidentId)
    val answer = PendingIntent.getActivity(ctx, id, Intent(open).putExtra(EXTRA_ANSWER, true), FLAGS)
    val decline = PendingIntent.getBroadcast(
      ctx, id, Intent(ctx, AlarmActionReceiver::class.java).setAction(ACTION_DISMISS).putExtra("incidentId", p.incidentId), FLAGS,
    )
    // Notifications layout (system RemoteViews, Geist unavailable): title "SCRY Red Phone", text "$TARN · reason".
    val title = ctx.getString(R.string.scry_notif_red_phone)
    val person = Person.Builder().setName(title).setImportant(true).build()
    val n = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(R.drawable.scry_ic_notification)
      .setColor(ContextCompat.getColor(ctx, R.color.scry_danger))
      .setContentTitle(title)
      .setContentText(notificationText(p, ctx.getString(R.string.scry_data_source)))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(update)
      .setTimeoutAfter(timeoutMs)
      .setContentIntent(answer)
      .apply {
        if (Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent()) {
          setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer))
          setFullScreenIntent(PendingIntent.getActivity(ctx, id + 1, open, FLAGS), true)
        } else {
          // Without the full-screen permission: a plain heads-up on the same channel. The system rejects CallStyle without full-screen/FGS (IllegalArgumentException).
          addAction(0, ctx.getString(R.string.scry_answer), answer)
          addAction(0, ctx.getString(R.string.scry_dismiss), decline)
        }
      }
      .build()
    if (!update) n.flags = n.flags or Notification.FLAG_INSISTENT
    nm.notify(id, n)
  }

  /** User reacted (answer/Exit/Dismiss): timer and call are cleared. */
  @Synchronized fun resolve(ctx: Context, incidentId: String) {
    pending.remove(incidentId)?.let(main::removeCallbacks)
    calls.remove(incidentId)
    ctx.getSystemService(NotificationManager::class.java).cancel(notificationId(incidentId))
  }

  /** Idempotent: called by both the controller timer and the screen timer. */
  @Synchronized fun miss(ctx: Context, p: AlarmPayload) {
    if (pending.remove(p.incidentId) == null) return
    calls.remove(p.incidentId)
    val nm = ctx.getSystemService(NotificationManager::class.java)
    nm.cancel(notificationId(p.incidentId))
    val n = NotificationCompat.Builder(ctx, MISSED_CHANNEL)
      .setSmallIcon(R.drawable.scry_ic_notification)
      .setColor(ContextCompat.getColor(ctx, R.color.scry_danger))
      .setContentTitle(ctx.getString(R.string.scry_missed_title))
      .setContentText(missedText(p, ctx.getString(R.string.scry_data_source)))
      .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
      .setAutoCancel(true)
      .apply {
        if (!isLocalTest(p.incidentId)) { // tap and "Open incident" go to the incident screen, like the exit link
          val open = PendingIntent.getActivity(
            ctx, notificationId(p.incidentId) + MISSED_OFFSET,
            Intent(Intent.ACTION_VIEW, Uri.parse(incidentDeepLink(p.incidentId))).setPackage(ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            FLAGS,
          )
          setContentIntent(open)
          addAction(0, ctx.getString(R.string.scry_open_incident), open)
        }
      }
      .build()
    nm.notify(notificationId(p.incidentId) + MISSED_OFFSET, n)
  }

  private fun ensureChannels(ctx: Context, nm: NotificationManager) {
    if (Build.VERSION.SDK_INT < 26) return
    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    nm.createNotificationChannel(
      NotificationChannel(CHANNEL, ctx.getString(R.string.scry_channel_red_phone), NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), attrs)
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 800, 600, 800, 600, 800)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setBypassDnd(true)
      },
    )
    nm.createNotificationChannel(
      NotificationChannel(MISSED_CHANNEL, ctx.getString(R.string.scry_channel_missed), NotificationManager.IMPORTANCE_DEFAULT),
    )
  }
}
