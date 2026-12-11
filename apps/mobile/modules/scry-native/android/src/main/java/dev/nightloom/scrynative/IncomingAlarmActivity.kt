package dev.nightloom.scrynative

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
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
      t.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).build())
      t.setLanguage(Locale.getDefault())
      t.speak(p.tts, TextToSpeech.QUEUE_FLUSH, null, p.incidentId)
    }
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
    tts?.shutdown()
    handler.removeCallbacksAndMessages(null)
    super.onDestroy()
  }
}
