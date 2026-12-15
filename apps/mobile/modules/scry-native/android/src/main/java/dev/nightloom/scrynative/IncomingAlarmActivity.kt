package dev.nightloom.scrynative

import android.animation.ObjectAnimator
import android.animation.TimeInterpolator
import android.animation.ValueAnimator
import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.view.animation.LinearInterpolator
import android.view.animation.PathInterpolator
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale

/**
 * Incoming Red Phone call screen: shown over the lock screen, no RN.
 * Look is design v2 (RedPhoneFull/Manual/Answered/Dark, ADR-0021); [redPhoneTone] picks the variant.
 */
class IncomingAlarmActivity : Activity() {
  private lateinit var p: AlarmPayload
  private var tts: TextToSpeech? = null
  private val handler = Handler(Looper.getMainLooper())
  private val animators = mutableListOf<ValueAnimator>()
  private val voiceAnims = mutableListOf<ValueAnimator>()
  private var tick: Runnable? = null
  private var animate = true
  private var fg = Color.WHITE
  private var bg = Color.BLACK
  private var red = false
  private var accent = Color.WHITE
  private var answeredOnce = false
  private val updateCb: (AlarmPayload) -> Unit = { onUpdate(it) }

  private fun <T : View> v(id: Int): T = findViewById(id)
  private fun dp(x: Float) = x * resources.displayMetrics.density
  private fun color(id: Int) = resources.getColor(id, theme)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val ex = intent.extras
    p = AlarmPayload.fromMap(ex?.keySet()?.associateWith { ex.get(it) })
    animate = ScryUi.motionOk(this) // reduced motion → final state
    setContentView(R.layout.scry_red_phone)
    bindView()
    handler.postDelayed({ AlarmController.miss(this, p); finish() }, AlarmController.TIMEOUT_MS)
    AlarmController.attach(p.incidentId, updateCb)
    if (intent.getBooleanExtra(AlarmController.EXTRA_ANSWER, false)) answer()
  }

  private fun box(fill: Int, stroke: Int? = null, radius: Float = 0f, oval: Boolean = false) = GradientDrawable().apply {
    shape = if (oval) GradientDrawable.OVAL else GradientDrawable.RECTANGLE
    setColor(fill)
    if (radius > 0f) cornerRadius = dp(radius)
    if (stroke != null) setStroke(dp(1f).toInt().coerceAtLeast(1), stroke)
  }

  private fun style(id: Int, face: Typeface, tabular: Boolean = false) = v<TextView>(id).apply {
    typeface = face; if (tabular) fontFeatureSettings = "tnum"
  }

  private val buttons = listOf(R.id.rp_decline to false, R.id.rp_answer to true, R.id.rp_exit100 to true, R.id.rp_exit50 to false)

  private fun fillButton(id: Int, filled: Boolean) = v<TextView>(id).apply {
    val ripple = if (filled) bg else fg
    setTextColor(ripple)
    background = RippleDrawable(ColorStateList.valueOf((ripple and 0x00FFFFFF) or 0x33000000), box(if (filled) fg else Color.TRANSPARENT, fg, 8f), box(Color.WHITE, radius = 8f))
  }

  /** Screen tone (RED at level 3, otherwise DARK) from the current [p]: all colors; called on every bindStatus (level can grow 2→3). */
  private fun applyTone() {
    red = redPhoneTone(p) == RedPhoneTone.RED
    bg = color(if (red) R.color.scry_danger else R.color.scry_bg_000)
    fg = color(if (red) R.color.scry_ink_inverse else R.color.scry_ink)
    accent = if (red) fg else color(R.color.scry_danger) // label, counter, blinking square, line
    window.statusBarColor = bg
    window.navigationBarColor = bg
    v<View>(R.id.rp_root).setBackgroundColor(bg)
    for (id in listOf(R.id.rp_label, R.id.rp_timer, R.id.rp_headline)) v<TextView>(id).setTextColor(accent)
    for (id in listOf(R.id.rp_avatar_letter, R.id.rp_ticker, R.id.rp_mint, R.id.rp_status_label, R.id.rp_status_title,
      R.id.rp_status_sub, R.id.rp_says, R.id.rp_tts, R.id.rp_test_note, R.id.rp_drill, R.id.rp_ans_status, R.id.rp_ans_status_sub, R.id.rp_powered, R.id.rp_computed, R.id.rp_dismiss)) v<TextView>(id).setTextColor(fg)
    v<View>(R.id.rp_powered).background = box(Color.TRANSPARENT, fg, 4f)
    v<View>(R.id.rp_dismiss).background = RippleDrawable(ColorStateList.valueOf((fg and 0x00FFFFFF) or 0x33000000), null, box(Color.WHITE, radius = 8f))
    v<View>(R.id.rp_card).background = box(Color.TRANSPARENT, fg, 8f)
    v<View>(R.id.rp_blink).setBackgroundColor(accent)
    v<View>(R.id.rp_drill).background = box(Color.TRANSPARENT, fg, 4f)
    v<View>(R.id.rp_ring).setBackgroundColor(accent)
    v<View>(R.id.rp_avatar).background = box(Color.TRANSPARENT, fg, oval = true)
    if (!answeredOnce) for ((id, filled) in buttons) fillButton(id, filled) // after the answer, bindAnswered styles the buttons
    val bars = v<LinearLayout>(R.id.rp_voice)
    for (i in 0 until bars.childCount) bars.getChildAt(i).setBackgroundColor(fg)
  }

  private fun bindView() {
    val semi = ScryUi.semi(this)
    val mono = ScryUi.mono(this)

    val root = v<View>(R.id.rp_root)
    val content = v<View>(R.id.rp_content)
    val pad = content.paddingTop
    root.setOnApplyWindowInsetsListener { _, ins ->
      @Suppress("DEPRECATION")
      content.setPadding(content.paddingLeft, maxOf(pad, ins.systemWindowInsetTop + dp(16f).toInt()), content.paddingRight,
        dp(32f).toInt() + ins.systemWindowInsetBottom)
      ins
    }

    style(R.id.rp_label, mono).text = getString(R.string.scry_rp_incoming)
    style(R.id.rp_timer, mono, tabular = true)
    style(R.id.rp_avatar_letter, mono).text = avatarLetter(p.symbol)
    style(R.id.rp_ticker, semi).text = tickerLabel(p.symbol)
    style(R.id.rp_mint, mono, tabular = true).text = shortMint(p.mint)
    style(R.id.rp_headline, semi)
    style(R.id.rp_status_label, mono)
    style(R.id.rp_status_title, semi)
    style(R.id.rp_status_sub, mono, tabular = true)
    style(R.id.rp_says, mono)
    style(R.id.rp_test_note, semi)
    style(R.id.rp_drill, mono).visibility = if (showDrillMarker(p)) View.VISIBLE else View.GONE
    style(R.id.rp_ans_status, semi)
    style(R.id.rp_ans_status_sub, mono)
    style(R.id.rp_tts, semi)
    style(R.id.rp_powered, mono)
    style(R.id.rp_computed, mono)
    style(R.id.rp_dismiss, mono).setOnClickListener { dismiss() }
    v<View>(R.id.rp_ring).alpha = 0.5f

    val avatar = v<View>(R.id.rp_avatar)
    avatar.outlineProvider = ViewOutlineProvider.BACKGROUND
    avatar.clipToOutline = true
    val logo = v<ImageView>(R.id.rp_logo)
    val ref = java.lang.ref.WeakReference(logo)
    LogoLoader.load(p.logoUrl, dp(48f).toInt()) { bmp ->
      if (!isDestroyed) ref.get()?.let { it.setImageBitmap(bmp); it.visibility = View.VISIBLE }
    }

    fun button(id: Int, label: String?, onClick: () -> Unit) {
      style(id, semi).apply {
        if (label != null) text = label
        setOnClickListener { onClick() }
      }
    }
    button(R.id.rp_decline, null) { decline() }
    button(R.id.rp_answer, null) { answer() }
    button(R.id.rp_exit100, getString(R.string.scry_exit_pct, 100)) { exit(100) }
    button(R.id.rp_exit50, getString(R.string.scry_exit_pct, 50)) { exit(50) }

    bindStatus()
    startChrome()
    startTimer(call = false)
  }

  /** Tone, reason, status and icon from the current [p]; also called in place on a repeated alarm for the same incident. */
  private fun bindStatus() {
    applyTone()
    v<TextView>(R.id.rp_headline).text = p.reason
    val (title, sub) = splitStatus(p.statusText)
    v<TextView>(R.id.rp_status_title).text = title
    v<TextView>(R.id.rp_status_sub).apply { text = sub ?: ""; visibility = if (sub == null) View.GONE else View.VISIBLE }
    val diamond = statusGlyph(p) == StatusGlyph.DIAMOND
    v<ImageView>(R.id.rp_glyph).apply {
      setImageResource(if (diamond) R.drawable.scry_rp_glyph_diamond else R.drawable.scry_rp_glyph_triangle)
      setColorFilter(if (!red && diamond) color(R.color.scry_info) else accent)
    }
  }

  /** Repeated alarm for the same incidentId (ADR-0022): no recreate, TTS and timers untouched; after the answer the new tts is not read. */
  private fun onUpdate(np: AlarmPayload) {
    if (isDestroyed || np.incidentId != p.incidentId) return
    p = np
    bindStatus()
    v<TextView>(R.id.rp_tts).text = p.tts // silent after the answer, no new speech (ADR-0022)
    if (answeredOnce) bindAnswered()
  }

  /** k-blink (1 s, step) and r-ring (line top to bottom, 1.6 s linear, infinite). Without animations the square and line stay put. */
  private fun startChrome() {
    if (!animate) return
    animators.add(ObjectAnimator.ofFloat(v<View>(R.id.rp_blink), View.ALPHA, 1f, 0.25f).apply {
      duration = BLINK_PERIOD_MS; interpolator = TimeInterpolator { blinkFraction(it) }
      repeatCount = ValueAnimator.INFINITE
      start()
    })
    val ring = v<View>(R.id.rp_ring)
    val root = v<View>(R.id.rp_root)
    animators.add(ValueAnimator.ofFloat(0f, 1f).apply {
      duration = RING_PERIOD_MS; interpolator = LinearInterpolator(); repeatCount = ValueAnimator.INFINITE
      addUpdateListener { ring.translationY = (it.animatedValue as Float) * (root.height - ring.height) }
      start()
    })
  }

  /** r-t: counter `T+MM:SS` from the start of the call; after the answer `MM:SS` from zero. Ticks once a second on the wall clock, independent of reduced motion. */
  private fun startTimer(call: Boolean) {
    val t = v<TextView>(R.id.rp_timer)
    tick?.let { t.removeCallbacks(it) }
    t.text = formatRingTimer(0, call)
    val t0 = SystemClock.elapsedRealtime()
    val r = object : Runnable {
      override fun run() {
        val now = SystemClock.elapsedRealtime()
        t.text = formatRingTimer(elapsedSeconds(t0, now), call)
        t.postDelayed(this, nextTickDelayMs(t0, now))
      }
    }
    tick = r
    t.postDelayed(r, nextTickDelayMs(t0, t0))
  }

  /** r-v: voice bars scaleY 0.3↔1 (ease-in-out), durations and delays from RedPhoneLogic; only while TTS is playing. */
  private fun setVoice(on: Boolean) {
    if (isDestroyed) return
    val bars = v<LinearLayout>(R.id.rp_voice)
    voiceAnims.forEach { it.cancel() }
    voiceAnims.clear()
    bars.visibility = if (on) View.VISIBLE else View.INVISIBLE
    if (!on) return
    if (bars.childCount == 0) {
      for (i in 0 until VOICE_BAR_COUNT) {
        val lp = LinearLayout.LayoutParams(dp(2f).toInt(), ViewGroup.LayoutParams.MATCH_PARENT)
        if (i < VOICE_BAR_COUNT - 1) lp.marginEnd = dp(6f).toInt()
        bars.addView(View(this).apply { setBackgroundColor(fg) }, lp)
      }
    }
    if (!animate) return
    for (i in 0 until bars.childCount) {
      voiceAnims.add(ObjectAnimator.ofFloat(bars.getChildAt(i), View.SCALE_Y, 0.3f, 1f).apply {
        duration = voiceBarDurationMs(i) / 2 // the 0.3 → 1 → 0.3 cycle is one forward plus one reverse leg, so each leg is half
        startDelay = voiceBarDelayMs(i)
        interpolator = PathInterpolator(0.42f, 0f, 0.58f, 1f) // CSS ease-in-out
        repeatMode = ValueAnimator.REVERSE; repeatCount = ValueAnimator.INFINITE
        start()
      })
    }
  }

  /** Status block and buttons after the answer, from the current [p]; repeatable: also called when the alarm updates in place (ADR-0022). */
  private fun bindAnswered() {
    val layout = answeredLayout(p)
    val test = layout == AnsweredLayout.TEST
    val title = v<TextView>(R.id.rp_ans_status)
    title.visibility = if (test) View.GONE else View.VISIBLE
    title.text = getString(if (layout == AnsweredLayout.EXIT_SECONDARY) R.string.scry_rp_ans_sold else R.string.scry_rp_ans_open)
    v<TextView>(R.id.rp_ans_status_sub).apply {
      text = p.statusText; visibility = if (test || p.statusText.isBlank()) View.GONE else View.VISIBLE
    }
    v<View>(R.id.rp_test_note).visibility = if (test) View.VISIBLE else View.GONE
    val exitVis = if (test) View.GONE else View.VISIBLE
    v<View>(R.id.rp_exit100).visibility = exitVis
    v<View>(R.id.rp_exit50).visibility = exitVis
    fillButton(R.id.rp_exit100, layout == AnsweredLayout.EXIT_PRIMARY)
    fillButton(R.id.rp_exit50, false)
    // Done is primary (56 dp, first) when Exit is not needed or is secondary; otherwise Dismiss is a quiet button at the bottom (≥48 dp).
    val primary = layout != AnsweredLayout.EXIT_PRIMARY
    val dismiss = v<TextView>(R.id.rp_dismiss)
    val btns = v<ViewGroup>(R.id.rp_answered_buttons)
    val at = if (primary) 0 else btns.childCount - 1
    if (btns.indexOfChild(dismiss) != at) { btns.removeView(dismiss); btns.addView(dismiss, at) } // no needless rebuilds, so TalkBack focus is not lost
    dismiss.text = getString(if (primary) R.string.scry_done else R.string.scry_dismiss)
    dismiss.textSize = if (primary) 16f else 11f
    dismiss.setTypeface(if (primary) ScryUi.semi(this) else ScryUi.mono(this), Typeface.NORMAL)
    dismiss.isAllCaps = !primary
    dismiss.letterSpacing = if (primary) 0f else 0.08f
    dismiss.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(if (primary) 56f else 48f).toInt())
      .apply { if (primary) bottomMargin = dp(8f).toInt() else topMargin = dp(8f).toInt() }
    if (primary) fillButton(R.id.rp_dismiss, true)
    else {
      dismiss.setTextColor(fg)
      dismiss.background = RippleDrawable(ColorStateList.valueOf((fg and 0x00FFFFFF) or 0x33000000), null, box(Color.WHITE, radius = 8f))
    }
  }

  /** RedPhoneAnswered state: "SCRY says" + TTS text (without a TTS engine the text is the only channel), exit 100/50/Dismiss. */
  private fun showAnswered() {
    v<TextView>(R.id.rp_label).text = getString(R.string.scry_rp_on_call)
    v<TextView>(R.id.rp_tts).text = p.tts
    v<View>(R.id.rp_incoming_group).visibility = View.GONE
    v<View>(R.id.rp_incoming_buttons).visibility = View.GONE
    v<View>(R.id.rp_answered_group).visibility = View.VISIBLE
    v<View>(R.id.rp_answered_buttons).visibility = View.VISIBLE
    bindAnswered()
    startTimer(call = true)
  }

  /** Same as the "Decline" notification button (AlarmActionReceiver): ack decline. */
  private fun decline() {
    ack("decline")
    done()
    finish()
  }

  private fun dismiss() {
    ack("dismiss")
    done()
    finish()
  }

  private fun ack(action: String) = IncidentAck.postAsync(this, p.incidentId, action)

  private fun answer() {
    if (answeredOnce) return
    answeredOnce = true
    ack("answer")
    handler.removeCallbacksAndMessages(null)
    AlarmController.answered(this, p)
    showAnswered()
    if (tts != null) return
    val text = p.tts
    tts = TextToSpeech(this) { status ->
      val t = tts ?: return@TextToSpeech
      if (status != TextToSpeech.SUCCESS) return@TextToSpeech
      t.setAudioAttributes(routeAudio())
      // The alarm text is always English (the server renders it in English), so the voice is pinned to match.
      t.setLanguage(Locale.US)
      // Release the headset (SCO) right after speech instead of waiting for onDestroy.
      t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
        override fun onStart(id: String?) { runOnUiThread { setVoice(true) } }
        override fun onDone(id: String?) { releaseAudioRoute(); runOnUiThread { setVoice(false) } }
        @Deprecated("Deprecated in Java") override fun onError(id: String?) { releaseAudioRoute(); runOnUiThread { setVoice(false) } }
      })
      t.speak(text, TextToSpeech.QUEUE_FLUSH, null, p.incidentId)
    }
  }

  /**
   * With a headset: VOICE_COMMUNICATION + setCommunicationDevice (API 31+);
   * otherwise USAGE_ALARM (loud speaker, audible from a phone lying on a table). Before API 31 it is always ALARM.
   */
  private fun routeAudio(): AudioAttributes {
    val usage = if (Build.VERSION.SDK_INT >= 31 && routeToHeadset()) AudioAttributes.USAGE_VOICE_COMMUNICATION
      else AudioAttributes.USAGE_ALARM
    return AudioAttributes.Builder().setUsage(usage).build()
  }

  @android.annotation.SuppressLint("InlinedApi")
  private val headsetTypes = setOf(
    AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_BLE_HEADSET,
  )

  @androidx.annotation.RequiresApi(31)
  private fun routeToHeadset(): Boolean = runCatching {
    val am = getSystemService(AudioManager::class.java)
    val d = am.availableCommunicationDevices.firstOrNull { it.type in headsetTypes } ?: return false
    am.setCommunicationDevice(d)
  }.getOrDefault(false)

  private fun releaseAudioRoute() {
    if (Build.VERSION.SDK_INT >= 31) runCatching { getSystemService(AudioManager::class.java).clearCommunicationDevice() }
  }

  private fun done() {
    handler.removeCallbacksAndMessages(null)
    AlarmController.resolve(this, p.incidentId)
  }

  /** Requires unlock, then deep-links into MainActivity. */
  private fun exit(pct: Int) {
    done()
    val open = {
      ack(if (pct == 100) "exit_100" else "exit_50") // after unlock
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(exitDeepLink(p.incidentId, pct))).setPackage(packageName))
      finish()
    }
    if (Build.VERSION.SDK_INT < 26) return open()
    getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
      override fun onDismissSucceeded() = open()
    })
  }

  /** New alarm while the screen is open (singleTask): same incident is updated in place, a different one recreates the screen. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    val ex = intent.extras
    val np = AlarmPayload.fromMap(ex?.keySet()?.associateWith { ex.get(it) })
    if (np.incidentId != p.incidentId) {
      AlarmController.forgetAnswered(p.incidentId)
      return recreate()
    }
    onUpdate(np)
    if (intent.getBooleanExtra(AlarmController.EXTRA_ANSWER, false)) answer()
  }

  /** "Back" = Dismiss: call cleared, ringtone stopped. */
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() = dismiss()

  /** Infinite animators pause off-screen (API 19+ pause; on API 34+ the platform does it itself). */
  override fun onStop() {
    tick?.let { v<TextView>(R.id.rp_timer).removeCallbacks(it) } // the tick reads the clock, so onStart catches up
    if (Build.VERSION.SDK_INT < 34) (animators + voiceAnims).forEach { if (it.isStarted) it.pause() }
    super.onStop()
  }

  override fun onStart() {
    super.onStart()
    tick?.let { val t = v<TextView>(R.id.rp_timer); t.removeCallbacks(it); t.post(it) } // avoids a duplicate loop after onCreate
    if (Build.VERSION.SDK_INT < 34) (animators + voiceAnims).forEach { if (it.isPaused) it.resume() }
  }

  override fun onDestroy() {
    AlarmController.detach(p.incidentId, updateCb)
    if (isFinishing) AlarmController.forgetAnswered(p.incidentId)
    releaseAudioRoute()
    tick?.let { v<TextView>(R.id.rp_timer).removeCallbacks(it) }
    animators.forEach { it.cancel() }
    voiceAnims.forEach { it.cancel() }
    tts?.shutdown()
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }
}
