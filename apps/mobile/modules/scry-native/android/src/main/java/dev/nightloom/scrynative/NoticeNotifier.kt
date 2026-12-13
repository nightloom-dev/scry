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

/** Уведомление NoticePush (ADR-0022): L1 тихое в шторке, L2 heads-up с Exit 100%. Макет Notifications, токены ADR-0021. */
object NoticeNotifier {
  private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  fun post(ctx: Context, n: NoticePayload) {
    if (!shouldShowNotice(AlarmController.callState(n.incidentId))) return
    val nm = ctx.getSystemService(NotificationManager::class.java)
    ensureChannels(ctx, nm)
    val id = noticeId(n.incidentId)
    fun view(uri: String, slot: Int) = PendingIntent.getActivity(
      ctx, id + slot,
      Intent(Intent.ACTION_VIEW, Uri.parse(uri)).setPackage(ctx.packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      FLAGS,
    )
    // Exit 100%: через NoticeExitActivity, она снимает уведомление (действие само его не снимает).
    fun exit(ctx: Context, incidentId: String, req: Int) = PendingIntent.getActivity(
      ctx, req, Intent(ctx, NoticeExitActivity::class.java).putExtra("incidentId", incidentId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), FLAGS,
    )
    val open = view(incidentDeepLink(n.incidentId), 0)
    val headsup = n.style == NoticeStyle.HEADSUP
    val b = NotificationCompat.Builder(ctx, n.style.channel)
      .setSmallIcon(R.drawable.scry_ic_notification)
      .setColor(ContextCompat.getColor(ctx, if (headsup) R.color.scry_caution else R.color.scry_ink))
      .setContentTitle(noticeTitle(n))
      .setContentText(noticeText(n, ctx.getString(R.string.scry_data_source)))
      .setPriority(if (headsup) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_LOW)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setOnlyAlertOnce(true) // повторный notice по инциденту обновляет, но не звенит
      .setAutoCancel(true)
      .setContentIntent(open)
    for (a in noticeActions(n)) when (a) {
      NoticeAction.EXIT_100 -> b.addAction(0, ctx.getString(R.string.scry_exit_pct, 100), exit(ctx, n.incidentId, id + 1))
      NoticeAction.OPEN -> b.addAction(0, ctx.getString(R.string.scry_open), open)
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
