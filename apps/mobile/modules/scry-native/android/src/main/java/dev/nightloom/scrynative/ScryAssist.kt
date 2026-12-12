package dev.nightloom.scrynative

import android.app.assist.AssistContent
import android.app.assist.AssistStructure
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.RequiresApi
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer
import android.view.View

// §4.1: роль цифрового ассистента. Сам сервис пуст — система требует его для роли.
class ScryVoiceInteractionService : VoiceInteractionService()

class ScrySessionService : VoiceInteractionSessionService() {
  override fun onNewSession(args: Bundle?): VoiceInteractionSession = ScrySession(this)
}

// Платформа требует RecognitionService в xml роли; голосом SCRY не пользуется.
class ScryRecognitionService : RecognitionService() {
  override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) { listener?.error(SpeechRecognizer.ERROR_CLIENT) }
  override fun onCancel(listener: Callback?) {}
  override fun onStopListening(listener: Callback?) {}
}

// Порядок прихода structure/screenshot не гарантирован; всё на главном потоке (колбэки + Handler), без блокировок.
// Решаем один раз: как только в структуре есть сущности, либо пришли оба, либо вышел таймаут (WAIT_MS от структуры, потолок MAX_WAIT_MS от onShow).
class ScrySession(private val service: ScrySessionService) : VoiceInteractionSession(service) {
  private val main = Handler(Looper.getMainLooper())
  private val layer by lazy { ChipLayer(context) { hide() } }
  private var gen = 0 // отсекает поздние ответы потоков после hide/нового показа
  private var done = false
  private var texts: List<Map<String, Any?>>? = null // null — структура ещё не пришла
  private var pkg: String? = null
  private var shot: Bitmap? = null
  private var shotSeen = false
  private var showAt = 0L
  private val timeout = Runnable { decide() }

  override fun onCreateContentView(): View = layer

  override fun onShow(args: Bundle?, showFlags: Int) {
    gen++
    layer.setChips(emptyList()) {} // чипы прошлого жеста не живут
    done = false; texts = null; pkg = null; shot = null; shotSeen = false
    main.removeCallbacks(timeout)
    showAt = SystemClock.uptimeMillis()
    main.postDelayed(timeout, MAX_WAIT_MS)
  }

  override fun onHide() {
    gen++
    layer.setChips(emptyList()) {}
    done = true
    shot = null
    main.removeCallbacks(timeout)
  }

  // API 29+: AssistState; 24–28: старая трёхаргументная сигнатура. Обе → onStructure.
  // structure == null или пустая (FLAG_SECURE) → пустые texts → OCR/подсказка.
  @RequiresApi(29)
  override fun onHandleAssist(state: AssistState) {
    if (state.isFocused) onStructure(state.assistStructure)
  }

  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun onHandleAssist(data: Bundle?, structure: AssistStructure?, content: AssistContent?) {
    if (Build.VERSION.SDK_INT < 29) onStructure(structure)
  }

  override fun onHandleScreenshot(screenshot: Bitmap?) {
    if (done) return
    shot = screenshot
    shotSeen = true
    if (texts != null) advance()
  }

  private fun onStructure(structure: AssistStructure?) {
    if (done) return
    texts = AssistScreen.collect(roots(structure))
    pkg = structure?.activityComponent?.packageName
    advance()
  }

  private fun advance() {
    // Сущности из структуры — сразу; иначе ждём скриншот для OCR (до таймаута).
    if (AssistScreen.located(texts ?: return).isNotEmpty() || shotSeen) return decide()
    // скриншот ждём WAIT_MS от прихода структуры, но не позже MAX_WAIT_MS от onShow (система ждёт assist data ~2 с)
    main.removeCallbacks(timeout)
    main.postDelayed(timeout, minOf(WAIT_MS, showAt + MAX_WAIT_MS - SystemClock.uptimeMillis()).coerceAtLeast(0))
  }

  private fun decide() {
    if (done) return
    done = true
    main.removeCallbacks(timeout)
    val t = texts ?: emptyList()
    val loc = AssistScreen.located(t)
    val bmp = shot
    shot = null
    if (loc.isNotEmpty() || bmp == null) return present(t, loc)
    val g = gen
    Thread {
      // Скриншот только в память: Ocr.recognizeBitmap, файла на диске нет (§4.3.1 п.7); текст не логируем (§11.3).
      val ocr = try {
        Ocr.recognizeBitmap(bmp)
      } catch (e: Exception) {
        android.util.Log.w("ScryAssist", "ocr failed: ${e.javaClass.simpleName}")
        emptyList()
      }
      main.post { if (g == gen) present(ocr, AssistScreen.located(ocr)) }
    }.start()
  }

  private fun present(texts: List<Map<String, Any?>>, loc: List<AssistScreen.Located>) {
    if (loc.size <= 1) return open(texts, loc.singleOrNull()?.ref)
    val chips = loc.take(AssistChips.MAX_ENTITIES)
    layer.setChips(chips) { i -> open(texts, chips[i].ref) }
    val g = gen
    val ctx = service.applicationContext
    Thread {
      val levels = AssistChips.fetchLevels(ctx, chips.map { it.ref })
      main.post { if (g == gen) levels.forEachIndexed { i, l -> layer.setLevel(i, l) } }
    }.start()
  }

  // Один X-Ray: entity == null — подсказка/выбор в шторке (JS).
  private fun open(texts: List<Map<String, Any?>>, entity: Map<String, Any?>?) {
    LaunchStore.pendingAssist = AssistScreen.payloadOf(texts, pkg, System.currentTimeMillis(), entity)
    val i = Intent(LaunchStore.ACTION_ASSIST).setClassName(service, OverlayActivity::class.java.name)
    try {
      // startAssistantActivity — API 26; NoSuchMethodError это Error, catch(Exception) его не ловит.
      if (Build.VERSION.SDK_INT >= 26) startAssistantActivity(i) else service.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: Exception) {
      android.util.Log.w("ScryAssist", "start failed: ${e.javaClass.simpleName}") // без содержимого экрана (§11.3)
      LaunchStore.pendingAssist = null
    } finally {
      finish()
    }
  }

  companion object {
    const val WAIT_MS = 1000L
    const val MAX_WAIT_MS = 2500L
  }

  private fun roots(s: AssistStructure?): List<AssistNode> =
    if (s == null) emptyList() else (0 until s.windowNodeCount).map {
      val w = s.getWindowNodeAt(it)
      AssistNode(left = w.left, top = w.top, children = listOf(node(w.rootViewNode))) // отступ окна — в корень обхода
    }

  private fun node(v: AssistStructure.ViewNode): AssistNode = AssistNode(
    text = if (v.isAssistBlocked) null else v.text?.toString(),
    visible = v.visibility == View.VISIBLE && !v.isAssistBlocked,
    inputType = if (Build.VERSION.SDK_INT >= 26) v.inputType else 0,
    left = v.left, top = v.top, width = v.width, height = v.height,
    scrollX = v.scrollX, scrollY = v.scrollY,
    children = (0 until v.childCount).map { node(v.getChildAt(it)) },
  )
}
