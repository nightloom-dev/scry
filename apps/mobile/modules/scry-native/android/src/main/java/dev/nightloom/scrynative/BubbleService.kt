package dev.nightloom.scrynative

import android.animation.ObjectAnimator
import android.animation.TimeInterpolator
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.abs

// Bubble state shared between the module and the service (one process).
object BubbleStore {
  @Volatile var pins: List<BubblePin> = emptyList()
  @Volatile var onChange: (() -> Unit)? = null // set by the live service
  @Volatile var emit: ((Map<String, Any?>) -> Unit)? = null // set by the module: Expo event onBubble (ADR-0013)
}

// Floating bubble of pinned tokens (TYPE_APPLICATION_OVERLAY), foreground specialUse.
// Limitation: statuses come only from bubble.update + FCM; WS /v1/live/pins while the bubble is visible would be the upgrade.
class BubbleService : Service() {
  private lateinit var wm: WindowManager
  private var root: LinearLayout? = null
  private var lp: WindowManager.LayoutParams? = null
  private var menuFor: String? = null
  private var menuShift = 0 // how far the window is shifted left to make room for the menu
  private val pulses = mutableListOf<ValueAnimator>()

  override fun onBind(i: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    wm = getSystemService(WINDOW_SERVICE) as WindowManager
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, getString(R.string.scry_channel_bubble), NotificationManager.IMPORTANCE_MIN),
    )
    val n: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.scry_ic_notification)
      .setColor(color(R.color.scry_ink_muted)) // neutral: the service notification carries no alarm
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
    val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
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

  private fun color(id: Int) = ContextCompat.getColor(this, id)

  private fun render() {
    val r = root ?: return
    pulses.forEach { it.cancel() }
    pulses.clear()
    r.removeAllViews()
    val pins = BubbleStore.pins
    if (pins.isEmpty()) { stopSelf(); return }
    val m = menuFor
    val at = pins.indexOfFirst { it.mint == m }
    // Bubble layout: circles in a column, the menu beside its token's circle (at its height): on the right edge it opens left, on the left edge right.
    val column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    pins.forEach { column.addView(circle(it, it.mint == m)) }
    val l = lp
    val base = (l?.x ?: 0) + menuShift // position of the circle column
    var shift = 0
    if (at < 0) {
      menuFor = null
      r.addView(column)
    } else {
      val menuLeft = base + dp(CIRCLE + 4) / 2 > resources.displayMetrics.widthPixels / 2
      val menu = menu(pins[at])
      val mlp = LinearLayout.LayoutParams(dp(MENU_W), LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = at * dp(PITCH) + dp(2) }
      if (menuLeft) {
        mlp.marginEnd = dp(10)
        r.addView(menu, mlp)
        r.addView(column)
        shift = minOf(dp(MENU_W + 10), base) // circles stay put: the window shifts left by the menu width
      } else {
        mlp.marginStart = dp(10)
        r.addView(column)
        r.addView(menu, mlp)
      }
    }
    if (l != null) {
      menuShift = shift
      l.x = base - shift
      runCatching { wm.updateViewLayout(r, l) }
    }
  }

  // 56 dp circle (1 dp border: ink for a token with the menu, otherwise line_strong) + 18 dp status badge at the bottom right, protruding 2 dp.
  private fun circle(p: BubblePin, open: Boolean): View {
    val frame = FrameLayout(this).apply {
      layoutParams = LinearLayout.LayoutParams(dp(CIRCLE + 4), dp(CIRCLE + 4)).apply { bottomMargin = dp(PITCH - CIRCLE - 4) }
      contentDescription = "${BubbleLogic.tokenName(p)} · ${getString(levelTone(p.level).labelRes())}" +
        when (BubbleLogic.incidentTone(p)) {
          LevelTone.DANGER -> " · ${getString(R.string.scry_bubble_incident_danger)}"
          LevelTone.CAUTION -> " · ${getString(R.string.scry_bubble_incident_caution)}"
          else -> ""
        }
    }
    val fill = color(R.color.scry_bg_100)
    val stroke = color(if (open) R.color.scry_ink else R.color.scry_line_strong)
    val t = TextView(this).apply {
      text = BubbleLogic.initial(p)
      setTextColor(color(R.color.scry_ink))
      typeface = ScryUi.mono(context)
      textSize = 16f
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(fill)
        setStroke(dp(1).coerceAtLeast(1), stroke)
      }
    }
    frame.addView(t, FrameLayout.LayoutParams(dp(CIRCLE), dp(CIRCLE)).apply { setMargins(dp(2), dp(2), 0, 0) })
    val tone = levelTone(p.level)
    val badgeBg = color(R.color.scry_bg_000)
    val badge = FrameLayout(this).apply {
      background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(badgeBg) }
    }
    badge.addView(
      View(this).apply { background = ToneBadge(tone, color(tone.colorRes())) },
      FrameLayout.LayoutParams(dp(10), dp(10), Gravity.CENTER),
    )
    frame.addView(badge, FrameLayout.LayoutParams(dp(18), dp(18), Gravity.BOTTOM or Gravity.END))
    // Incident: the caution/danger outline is always visible (also with reduced motion); the outline k-blink goes on top if animations are allowed.
    BubbleLogic.incidentTone(p)?.let { tone ->
      val ring = View(this).apply {
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setStroke(dp(2), color(tone.colorRes()))
        }
      }
      // 60 dp halo: a 28–30 dp band from the center, outside the circle border (27–28 dp); under the status badge (index 1).
      frame.addView(ring, 1, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      if (ScryUi.motionOk(this)) {
        pulses += ObjectAnimator.ofFloat(ring, View.ALPHA, 1f, 0.25f).apply {
          duration = BLINK_PERIOD_MS
          interpolator = TimeInterpolator { blinkFraction(it) }
          repeatCount = ValueAnimator.INFINITE
          start()
        }
      }
    }
    touch(frame, p)
    return frame
  }

  // Drag moves the whole window; tap opens X-Ray (or closes the menu); long press opens this token's menu.
  private fun touch(v: View, p: BubblePin) {
    val slop = ViewConfiguration.get(this).scaledTouchSlop
    var downX = 0f; var downY = 0f; var winX = 0; var winY = 0
    var moved = false; var longFired = false
    val long = Runnable { longFired = true; v.performLongClick() }
    v.setOnClickListener { if (menuFor != null) { menuFor = null; render() } else probeClipboard(p.mint) }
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

  // Menu: 232 dp card (bg_100, line_strong border, radius 8), 56 dp header with the token name, 48 dp items separated by lines.
  // Price and 24h change are not shown: Pin has no such fields (the contract is unchanged).
  private fun menu(p: BubblePin): View = LinearLayout(this).apply {
    val mint = p.mint
    orientation = LinearLayout.VERTICAL
    val fill = color(R.color.scry_bg_100)
    val stroke = color(R.color.scry_line_strong)
    background = GradientDrawable().apply {
      setColor(fill)
      setStroke(dp(1).coerceAtLeast(1), stroke)
      cornerRadius = dp(8).toFloat()
    }
    clipToOutline = true // rounded corners are not clipped by item highlights
    val face = ScryUi.regular(context)
    addView(TextView(context).apply {
      text = BubbleLogic.tokenName(p)
      setTextColor(color(R.color.scry_ink))
      typeface = ScryUi.semi(context)
      textSize = 16f
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(16), 0, dp(16), 0)
      setOnClickListener { menuFor = null; render(); openXray(mint) }
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(56)))
    fun item(label: String, ink: Int, act: () -> Unit) {
      addView(View(context).apply { setBackgroundColor(color(R.color.scry_line)) }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1).coerceAtLeast(1)))
      addView(TextView(context).apply {
        text = label
        setTextColor(color(ink))
        typeface = face
        textSize = 16f
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(16), 0, dp(16), 0)
        setOnClickListener { menuFor = null; act() }
      }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(48)))
    }
    item(getString(R.string.scry_bubble_unpin, BubbleLogic.tokenName(p)), R.color.scry_ink) {
      BubbleStore.pins = BubbleStore.pins.filter { it.mint != mint }
      BubbleStore.emit?.invoke(mapOf("type" to "unpin", "mint" to mint))
      render()
    }
    item(getString(R.string.scry_bubble_open_shields), R.color.scry_ink) {
      packageManager.getLaunchIntentForPackage(packageName)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let(::startActivity)
      render()
    }
    item(getString(R.string.scry_bubble_hide), R.color.scry_ink_muted) { BubbleStore.emit?.invoke(mapOf("type" to "hidden")); stopSelf() }
  }

  private fun openXray(mint: String) = startActivity(xrayIntent(this, mint))

  // Tap checks the clipboard; if it is empty or has no entities, open the token's X-Ray (ClipboardProbeActivity decides).
  private fun probeClipboard(mint: String) = startActivity(ClipboardProbeActivity.intent(this, "clipboard", mint))

  override fun onDestroy() {
    BubbleStore.onChange = null
    pulses.forEach { it.cancel() }
    root?.let { runCatching { wm.removeView(it) } }
    root = null
    super.onDestroy()
  }

  companion object {
    fun xrayIntent(c: Context, mint: String): Intent =
      Intent(Intent.ACTION_VIEW, Uri.parse(BubbleLogic.xrayLink(mint)), c, OverlayActivity::class.java)
        .putExtra("scry_origin", "bubble")
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    const val CHANNEL = "scry_bubble"
    const val NOTIF_ID = 4107
    private const val CIRCLE = 56 // dp
    private const val PITCH = 68 // column step: 56 + 12
    private const val MENU_W = 232

    fun show(c: Context) { c.startForegroundService(Intent(c, BubbleService::class.java)) }
    fun hide(c: Context) { c.stopService(Intent(c, BubbleService::class.java)) }
  }
}
