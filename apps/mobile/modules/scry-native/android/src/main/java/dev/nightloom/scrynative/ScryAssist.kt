package dev.nightloom.scrynative

import android.app.assist.AssistContent
import android.app.assist.AssistStructure
import android.content.Intent
import android.os.Bundle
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
  // Старая сигнатура работает на всех API (24+); на 29+ AssistState по умолчанию делегирует сюда.
  // structure == null или пустая (FLAG_SECURE) → payload с пустым screen.texts → JS показывает «нет сущностей».
  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun onHandleAssist(data: Bundle?, structure: AssistStructure?, content: AssistContent?) {
    LaunchStore.pendingAssist = AssistScreen.payload(roots(structure), structure?.activityComponent?.packageName, System.currentTimeMillis())
    val i = Intent(LaunchStore.ACTION_ASSIST).setClassName(service, OverlayActivity::class.java.name)
    try {
      startAssistantActivity(i)
    } catch (e: Exception) {
      android.util.Log.w("ScryAssist", "startAssistantActivity failed: ${e.javaClass.simpleName}") // без содержимого экрана (§11.3)
      service.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    finish()
  }

  private fun roots(s: AssistStructure?): List<AssistNode> =
    if (s == null) emptyList() else (0 until s.windowNodeCount).map { node(s.getWindowNodeAt(it).rootViewNode) }

  private fun node(v: AssistStructure.ViewNode): AssistNode = AssistNode(
    text = if (v.isAssistBlocked) null else v.text?.toString(),
    visible = v.visibility == View.VISIBLE && !v.isAssistBlocked,
    inputType = v.inputType,
    left = v.left, top = v.top, width = v.width, height = v.height,
    scrollX = v.scrollX, scrollY = v.scrollY,
    children = (0 until v.childCount).map { node(v.getChildAt(it)) },
  )
}
