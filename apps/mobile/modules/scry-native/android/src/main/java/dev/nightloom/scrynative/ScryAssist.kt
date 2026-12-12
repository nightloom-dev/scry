package dev.nightloom.scrynative

import android.app.assist.AssistContent
import android.app.assist.AssistStructure
import android.content.Intent
import android.os.Build
import android.os.Bundle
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

class ScrySession(private val service: ScrySessionService) : VoiceInteractionSession(service) {
  // API 29+: AssistState; 24–28: старая трёхаргументная сигнатура. Обе → handle.
  // structure == null или пустая (FLAG_SECURE) → payload с пустым screen.texts → шторка покажет подсказку.
  @RequiresApi(29)
  override fun onHandleAssist(state: AssistState) {
    if (state.isFocused) handle(state.assistStructure) else finish()
  }

  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun onHandleAssist(data: Bundle?, structure: AssistStructure?, content: AssistContent?) {
    if (Build.VERSION.SDK_INT < 29) handle(structure)
  }

  private fun handle(structure: AssistStructure?) {
    LaunchStore.pendingAssist = AssistScreen.payload(roots(structure), structure?.activityComponent?.packageName, System.currentTimeMillis())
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
