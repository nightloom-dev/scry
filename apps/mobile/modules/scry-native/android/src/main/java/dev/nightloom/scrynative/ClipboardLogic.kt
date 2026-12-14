package dev.nightloom.scrynative

// Pure choice of action from the clipboard (ADR-0023). No android classes: runs in JUnit.
object ClipboardLogic {
  /** Text cap in an Intent (Binder transaction ~1 MB): entities are searched at the start. */
  const val MAX_TEXT = 20_000

  sealed class Action {
    data class OpenText(val text: String) : Action()
    data class OpenToken(val mint: String) : Action()
    object Empty : Action()
    object NoEntities : Action()
  }

  /**
      * [clip] is the clipboard text (null/empty: nothing to check), [fallbackMint] is the tapped bubble's token.
      * Entity found: sheet with the text; otherwise the bubble token if there is one; otherwise a message.
   */
  fun decide(clip: String?, fallbackMint: String?): Action {
    val text = clip?.takeIf { it.isNotBlank() }?.take(MAX_TEXT)
    val hasEntity = text != null && EntityGrammar.extractEntities(text).any { it !is ExtractedEntity.PostTime }
    return when {
      hasEntity -> Action.OpenText(text!!)
      fallbackMint != null -> Action.OpenToken(fallbackMint)
      text == null -> Action.Empty
      else -> Action.NoEntities
    }
  }

  /** Payload source: only known entry points (LaunchSource), otherwise plain process_text. */
  fun source(origin: String?): String = if (origin == "tile" || origin == "clipboard") origin else "process_text"
}
