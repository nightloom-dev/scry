package dev.nightloom.scrynative

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences
import android.view.View
import android.widget.RemoteViews
import java.net.HttpURLConnection
import java.net.URL
import java.text.DateFormat
import java.util.Date

/**
 * Виджет щитов (ADR-0023, §4.11): RemoteViews без JS. Данные: WidgetPush (ScryMessagingService) и
 * GET /v1/guards по updatePeriodMillis/добавлению виджета (onUpdate). Ошибка или 401 — остаются последние данные.
 */
class ScryWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(c: Context, mgr: AppWidgetManager, ids: IntArray) {
    render(c, mgr, ids)
    val app = c.applicationContext
    val pending = goAsync()
    Thread {
      try {
        refresh(app)
      } catch (e: Exception) {
        android.util.Log.w("ScryWidget", "refresh failed: ${e.javaClass.name}")
      } finally {
        pending.finish()
      }
    }.start()
  }

  companion object {
    private const val PREFS = "scry_widget"
    private const val TIMEOUT_MS = 4000

    /** Push с новыми данными: сохранить и перерисовать (из любого потока). */
    fun push(c: Context, d: WidgetData) {
      save(c, WidgetLogic.keepEvent(d, load(c)))
      renderAll(c)
    }

    /** Блокирующе, только с фонового потока. Нет сессии/JWT, не-2xx, сеть, чужой формат — данные не трогаем. */
    fun refresh(c: Context) {
      val s = SessionStore.load(c) ?: return
      if (s.jwt == null) return
      val parts = ArrayList<WidgetLogic.Snapshot>()
      for (cl in WidgetLogic.CLUSTERS) parts.add(fetch(s, cl) ?: return)
      val fresh = WidgetLogic.combine(parts, System.currentTimeMillis()) ?: return
      save(c, WidgetLogic.keepEvent(fresh, load(c)))
      renderAll(c)
    }

    private fun fetch(s: Session, cluster: String): WidgetLogic.Snapshot? = runCatching {
      val r = WidgetLogic.guardsRequest(s, cluster)
      val conn = URL(r.url).openConnection() as HttpURLConnection
      try {
        conn.requestMethod = "GET"
        conn.connectTimeout = TIMEOUT_MS
        conn.readTimeout = TIMEOUT_MS
        r.headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
        if (conn.responseCode !in 200..299) null
        else WidgetLogic.parseGuards(conn.inputStream.bufferedReader().use { it.readText() })
      } finally {
        conn.disconnect()
      }
    }.getOrNull()

    private fun prefs(c: Context): SharedPreferences = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun save(c: Context, d: WidgetData) {
      val e = prefs(c).edit().putInt("armed", d.armed).putLong("receivedAt", d.receivedAtMs)
      if (d.heartbeatAtMs != null) e.putLong("heartbeatAt", d.heartbeatAtMs) else e.remove("heartbeatAt")
      if (d.lastEvent != null && d.lastEventAtMs != null) {
        e.putString("lastEvent", d.lastEvent).putLong("lastEventAt", d.lastEventAtMs)
      } else {
        e.remove("lastEvent").remove("lastEventAt")
      }
      e.apply()
    }

    private fun load(c: Context): WidgetData? {
      val p = prefs(c)
      if (!p.contains("armed") || !p.contains("receivedAt")) return null
      val ev = p.getString("lastEvent", null)
      return WidgetData(
        armed = p.getInt("armed", 0),
        heartbeatAtMs = if (p.contains("heartbeatAt")) p.getLong("heartbeatAt", 0L) else null,
        receivedAtMs = p.getLong("receivedAt", 0L),
        lastEvent = ev,
        lastEventAtMs = if (ev != null && p.contains("lastEventAt")) p.getLong("lastEventAt", 0L) else null,
      )
    }

    private fun renderAll(c: Context) {
      val mgr = AppWidgetManager.getInstance(c)
      val ids = mgr.getAppWidgetIds(ComponentName(c, ScryWidgetProvider::class.java))
      if (ids.isNotEmpty()) render(c, mgr, ids)
    }

    private fun render(c: Context, mgr: AppWidgetManager, ids: IntArray) {
      val d = load(c)
      val v = RemoteViews(c.packageName, R.layout.scry_widget)
      val state = WidgetLogic.monitoring(d, System.currentTimeMillis())
      val statusRes = when (state) {
        Monitoring.ON -> R.string.scry_widget_on
        Monitoring.WARN -> R.string.scry_widget_warn
        Monitoring.NONE -> R.string.scry_widget_none
      }
      val textColor = when (state) {
        Monitoring.ON -> R.color.scry_ink_muted
        Monitoring.WARN -> R.color.scry_caution
        Monitoring.NONE -> R.color.scry_ink_faint
      }
      val dotColor = if (state == Monitoring.WARN) R.color.scry_caution else R.color.scry_ink
      v.setTextViewText(R.id.scry_w_status, c.getString(statusRes))
      v.setTextColor(R.id.scry_w_status, c.getColor(textColor))
      v.setInt(R.id.scry_w_dot, "setColorFilter", c.getColor(dotColor))
      val n = d?.armed ?: 0
      v.setTextViewText(R.id.scry_w_count, d?.armed?.toString() ?: "–")
      v.setTextViewText(R.id.scry_w_label, c.resources.getQuantityString(R.plurals.scry_widget_guards, n))
      val ev = d?.lastEvent
      val evAt = d?.lastEventAtMs
      if (ev != null && evAt != null) {
        v.setViewVisibility(R.id.scry_w_event_block, View.VISIBLE)
        v.setTextViewText(R.id.scry_w_event, ev)
        v.setTextViewText(R.id.scry_w_event_time, DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(evAt)))
      } else {
        v.setViewVisibility(R.id.scry_w_event_block, View.GONE)
      }
      c.packageManager.getLaunchIntentForPackage(c.packageName)?.let {
        val pi = PendingIntent.getActivity(c, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        v.setOnClickPendingIntent(R.id.scry_w_root, pi)
      }
      mgr.updateAppWidget(ids, v)
    }
  }
}
