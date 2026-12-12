package dev.nightloom.scrynative

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.view.View
import android.widget.ImageView
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale

/** Экран входящего звонка Red Phone (§4.10.3–5): поверх блокировки, без RN. */
class IncomingAlarmActivity : Activity() {
  private lateinit var p: AlarmPayload
  private var tts: TextToSpeech? = null
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var ttsText: TextView

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val ex = intent.extras
    p = AlarmPayload.fromMap(ex?.keySet()?.associateWith { ex.get(it) })
    setContentView(buildView())
    handler.postDelayed({ AlarmController.miss(this, p); finish() }, AlarmController.TIMEOUT_MS)
    if (intent.getBooleanExtra(AlarmController.EXTRA_ANSWER, false)) answer()
  }

  private fun buildView(): LinearLayout {
    fun text(s: String, size: Float, bold: Boolean = false, color: Int = Color.WHITE) = TextView(this).apply {
      text = s; textSize = size; setTextColor(color); gravity = Gravity.CENTER
      if (bold) setTypeface(null, Typeface.BOLD)
      setPadding(0, 12, 0, 12)
    }
    fun button(label: String, onClick: () -> Unit) = Button(this).apply {
      text = label; setOnClickListener { onClick() }
    }
    ttsText = text("", 16f)
    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; setPadding(48, 48, 48, 48)
      setBackgroundColor(Color.parseColor("#7A0010"))
      layoutParams = ViewGroup.LayoutParams(-1, -1)
      addView(text(getString(R.string.scry_incoming), 14f))
      val logoPx = (160 * resources.displayMetrics.density).toInt()
      val logo = ImageView(this@IncomingAlarmActivity).apply {
        layoutParams = LinearLayout.LayoutParams(logoPx, logoPx); visibility = View.GONE
      }
      addView(logo)
      val ref = java.lang.ref.WeakReference(logo)
      LogoLoader.load(p.logoUrl, logoPx) { bmp ->
        if (!isDestroyed) ref.get()?.let { it.setImageBitmap(bmp); it.visibility = View.VISIBLE }
      }
      addView(text(p.symbol, 40f, bold = true))
      addView(text(p.reason, 18f))
      addView(text(p.statusText, 16f, bold = true, color = if (p.autoExecuted) Color.GREEN else Color.YELLOW))
      addView(text(getString(R.string.scry_powered_by), 12f, color = Color.LTGRAY))
      addView(text(getString(R.string.scry_computed_by), 12f, color = Color.LTGRAY))
      addView(ttsText)
      addView(button(getString(R.string.scry_answer)) { answer() })
      addView(button(getString(R.string.scry_exit_pct, 100)) { exit(100) })
      addView(button(getString(R.string.scry_exit_pct, 50)) { exit(50) })
      addView(button(getString(R.string.scry_dismiss)) { dismiss() })
    }
  }

  private fun dismiss() {
    ack("dismiss")
    done()
    finish()
  }

  private fun ack(action: String) = IncidentAck.postAsync(this, p.incidentId, action)

  private fun answer() {
    ack("answer")
    done()
    ttsText.text = p.tts // без движка TTS текст — единственный канал (§4.10.4)
    if (tts != null) return
    tts = TextToSpeech(this) { status ->
      val t = tts ?: return@TextToSpeech
      if (status != TextToSpeech.SUCCESS) return@TextToSpeech
      t.setAudioAttributes(routeAudio())
      t.setLanguage(Locale.getDefault())
      // Гарнитуру (SCO) освобождаем сразу после речи, не ждём onDestroy.
      t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
        override fun onStart(id: String?) {}
        override fun onDone(id: String?) = releaseAudioRoute()
        @Deprecated("Deprecated in Java") override fun onError(id: String?) = releaseAudioRoute()
      })
      t.speak(p.tts, TextToSpeech.QUEUE_FLUSH, null, p.incidentId)
    }
  }

  /**
   * §4.10.4: с гарнитурой — VOICE_COMMUNICATION + setCommunicationDevice (API 31+);
   * иначе USAGE_ALARM (громкий динамик, слышно у лежащего телефона). До API 31 — всегда ALARM.
   * Проверить на Seeker с гарнитурой.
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

  /** Требует разблокировки, затем deep link в MainActivity (§4.10.5). */
  private fun exit(pct: Int) {
    done()
    val open = {
      ack(if (pct == 100) "exit_100" else "exit_50") // после разблокировки
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(exitDeepLink(p.incidentId, pct))).setPackage(packageName))
      finish()
    }
    if (Build.VERSION.SDK_INT < 26) return open()
    getSystemService(KeyguardManager::class.java).requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
      override fun onDismissSucceeded() = open()
    })
  }

  /** Новая тревога при открытом экране: singleTask доставляет её сюда, показываем свежую. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    recreate()
  }

  /** «Назад» = Dismiss: звонок снят, рингтон остановлен. */
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() = dismiss()

  override fun onDestroy() {
    releaseAudioRoute()
    tts?.shutdown()
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }
}
