package dev.nightloom.scrynative

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import kotlin.math.abs

// Состояние пузыря между модулем и сервисом (один процесс).
object BubbleStore {
  @Volatile var pins: List<BubblePin> = emptyList()
  @Volatile var onChange: (() -> Unit)? = null // выставляет живой сервис
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null // выставляет модуль: Expo-событие onBubble (ADR-0013)
}

// §4.3.4: плавающий пузырь закреплённых токенов (TYPE_APPLICATION_OVERLAY), foreground specialUse.
// ponytail: статусы только из bubble.update + FCM; WS /v1/live/pins при видимом пузыре — апгрейд.
class BubbleService : Service() {
  private lateinit var wm: WindowManager
  private var root: LinearLayout? = null
  private var lp: WindowManager.LayoutParams? = null
  private var menuFor: String? = null
  private val pulses = mutableListOf<ValueAnimator>()

  override fun onBind(i: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    wm = getSystemService(WINDOW_SERVICE) as WindowManager
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, getString(R.string.scry_channel_bubble), NotificationManager.IMPORTANCE_MIN),
    )
    val n: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(getString(R.string.scry_bubble_notification))
      .setOngoing(true)
      .build()
    ServiceCompat.startForeground(
      this, NOTIF_ID, n, if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0,
    )
    BubbleStore.onChange = { root?.post { render() } }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!Settings.canDrawOverlays(this) || BubbleStore.pins.isEmpty()) { stopSelf(); return START_NOT_STICKY }
    if (root == null) attach()
    render()
    return START_NOT_STICKY
  }

  private fun attach() {
    val r = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    val p = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
      PixelFormat.TRANSLUCENT,
    ).apply { gravity = Gravity.TOP or Gravity.START; x = 0; y = dp(160) }
    wm.addView(r, p)
    root = r
    lp = p
  }

  private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

  private fun render() {
    val r = root ?: return
    pulses.forEach { it.cancel() }
    pulses.clear()
    r.removeAllViews()
    val pins = BubbleStore.pins
    if (pins.isEmpty()) { stopSelf(); return }
    pins.forEach { r.addView(circle(it)) }
    val m = menuFor
    if (m != null && pins.any { it.mint == m }) r.addView(menu(m)) else menuFor = null
  }

  private fun circle(p: BubblePin): View {
    val size = dp(52)
    val t = TextView(this).apply {
      text = BubbleLogic.label(p)
      setTextColor(Color.WHITE)
      textSize = 12f
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(0xFF1B1F27.toInt())
        setStroke(dp(4), BubbleLogic.ringColor(p.level))
      }
      layoutParams = LinearLayout.LayoutParams(size, size).apply { setMargins(dp(4), dp(4), dp(4), dp(4)) }
    }
    if (BubbleLogic.pulses(p)) {
      pulses += ObjectAnimator.ofFloat(t, View.ALPHA, 1f, 0.45f).apply {
        duration = 700
        repeatMode = ValueAnimator.REVERSE
        repeatCount = ValueAnimator.INFINITE
        start()
      }
    }
    touch(t, p)
    return t
  }

  // Перетаскивание всего окна; тап — X-Ray (или закрыть меню); долгий тап — меню этого токена.
  private fun touch(v: View, p: BubblePin) {
    val slop = ViewConfiguration.get(this).scaledTouchSlop
    var downX = 0f; var downY = 0f; var winX = 0; var winY = 0
    var moved = false; var longFired = false
    val long = Runnable { longFired = true; v.performLongClick() }
    v.setOnClickListener { if (menuFor != null) { menuFor = null; render() } else openXray(p.mint) }
    v.setOnLongClickListener {
      menuFor = if (menuFor == p.mint) null else p.mint
      render()
      true
    }
    v.setOnTouchListener { _, e ->
      val l = lp ?: return@setOnTouchListener false
      when (e.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = e.rawX; downY = e.rawY; winX = l.x; winY = l.y; moved = false; longFired = false
          v.postDelayed(long, ViewConfiguration.getLongPressTimeout().toLong())
        }
        MotionEvent.ACTION_MOVE -> {
          if (!moved && (abs(e.rawX - downX) > slop || abs(e.rawY - downY) > slop)) { moved = true; v.removeCallbacks(long) }
          if (moved) {
            val dm = resources.displayMetrics
            val (x, y) = BubbleLogic.clamp(
              winX + (e.rawX - downX).toInt(), winY + (e.rawY - downY).toInt(),
              root?.width ?: 0, root?.height ?: 0, dm.widthPixels, dm.heightPixels,
            )
            l.x = x; l.y = y
            root?.let { wm.updateViewLayout(it, l) }
          }
        }
        MotionEvent.ACTION_UP -> {
          v.removeCallbacks(long)
          if (!moved && !longFired) v.performClick()
        }
        MotionEvent.ACTION_CANCEL -> v.removeCallbacks(long)
      }
      true
    }
  }

  private fun menu(mint: String): View = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    setBackgroundColor(0xF01B1F27.toInt())
    setPadding(dp(12), dp(8), dp(12), dp(8))
    fun item(label: Int, act: () -> Unit) = addView(TextView(context).apply {
      text = getString(label)
      setTextColor(Color.WHITE)
      textSize = 14f
      setPadding(0, dp(8), 0, dp(8))
      setOnClickListener { menuFor = null; act() }
    })
    item(R.string.scry_bubble_unpin) {
      BubbleStore.pins = BubbleStore.pins.filter { it.mint != mint }
      BubbleStore.emit?.invoke(mapOf("type" to "unpin", "mint" to mint))
      render()
    }
    item(R.string.scry_bubble_open_shields) {
      packageManager.getLaunchIntentForPackage(packageName)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let(::startActivity)
      render()
    }
    item(R.string.scry_bubble_hide) { BubbleStore.emit?.invoke(mapOf("type" to "hidden")); stopSelf() }
  }

  private fun openXray(mint: String) {
    startActivity(
      Intent(Intent.ACTION_VIEW, Uri.parse(BubbleLogic.xrayLink(mint)), this, OverlayActivity::class.java)
        .putExtra("scry_origin", "bubble")
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
  }

  override fun onDestroy() {
    BubbleStore.onChange = null
    pulses.forEach { it.cancel() }
    root?.let { runCatching { wm.removeView(it) } }
    root = null
    super.onDestroy()
  }

  companion object {
    const val CHANNEL = "scry_bubble"
    const val NOTIF_ID = 4107

    fun show(c: Context) { c.startForegroundService(Intent(c, BubbleService::class.java)) }
    fun hide(c: Context) { c.stopService(Intent(c, BubbleService::class.java)) }
  }
}
