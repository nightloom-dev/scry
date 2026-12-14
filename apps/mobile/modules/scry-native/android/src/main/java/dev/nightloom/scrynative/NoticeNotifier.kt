package dev.nightloom.scrynative

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** NoticePush notification (ADR-0022): L1 is quiet in the shade, L2 is a heads-up with Exit 100%. Notifications layout, ADR-0021 tokens. */
object NoticeNotifier {
  private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  fun post(ctx: Context, n: NoticePayload) {
    if (!shouldShowNotice(AlarmController.callState(n.incidentId))) return
    val nm = ctx.getSystemService(NotificationManager::class.java)
    ensureChannels(ctx, nm)
    val id = noticeId(n.incidentId)
    // Buttons go through NoticeActionActivity: it clears the notification (the action does not clear it itself).
    fun action(pct: Int?, slot: Int) = PendingIntent.getActivity(
      ctx, id + slot,
      Intent(ctx, NoticeActionActivity::class.java).putExtra(NoticeActionActivity.EXTRA_INCIDENT, n.incidentId)
        .apply { if (pct != null) putExtra(NoticeActionActivity.EXTRA_PCT, pct) }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      FLAGS,
    )
    val open = PendingIntent.getActivity(
      ctx, id,
      Intent(Intent.ACTION_VIEW, Uri.parse(noticeLink(n.incidentId, null))).setPackage(ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      FLAGS,
    )
    val headsup = n.style == NoticeStyle.HEADSUP
    val b = NotificationCompat.Builder(ctx, n.style.channel)
      .setSmallIcon(R.drawable.scry_ic_notification)
      .setColor(ContextCompat.getColor(ctx, if (headsup) R.color.scry_caution else R.color.scry_ink))
      .setContentTitle(noticeTitle(n))
      .setContentText(noticeText(n, ctx.getString(R.string.scry_data_source)))
      .setPriority(if (headsup) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_LOW)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setOnlyAlertOnce(true) // a repeated notice for an incident updates it without ringing
      .setAutoCancel(true)
      .setContentIntent(open)
    for (a in noticeActions(n)) when (a) {
      NoticeAction.EXIT_100 -> b.addAction(0, ctx.getString(R.string.scry_exit_pct, 100), action(100, 1))
      NoticeAction.OPEN -> b.addAction(0, ctx.getString(R.string.scry_open), action(null, 2))
    }
    nm.notify(id, b.build())
  }

  fun cancel(ctx: Context, incidentId: String) {
    ctx.getSystemService(NotificationManager::class.java).cancel(noticeId(incidentId))
  }

  private fun ensureChannels(ctx: Context, nm: NotificationManager) {
    if (Build.VERSION.SDK_INT < 26) return
    nm.createNotificationChannel(
      NotificationChannel(NoticeStyle.QUIET.channel, ctx.getString(R.string.scry_channel_quiet), NotificationManager.IMPORTANCE_LOW),
    )
    nm.createNotificationChannel(
      NotificationChannel(NoticeStyle.HEADSUP.channel, ctx.getString(R.string.scry_channel_headsup), NotificationManager.IMPORTANCE_HIGH),
    )
  }
}
