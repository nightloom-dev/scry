package dev.nightloom.scrynative

// Чистый выбор действия по буферу обмена (§4.3.4, ADR-0023). Без android-классов: гоняется в JUnit.
object ClipboardLogic {
  /** Потолок текста в Intent (транзакция Binder ~1 МБ): сущности ищутся в начале. */
  const val MAX_TEXT = 20_000

  sealed class Action {
    data class OpenText(val text: String) : Action()
    data class OpenToken(val mint: String) : Action()
    object Empty : Action()
    object NoEntities : Action()
  }

  /**
   * [clip] — текст буфера (null/пусто — нечего проверять), [fallbackMint] — токен тапнутого пузыря.
   * Сущность есть → шторка с текстом; иначе токен пузыря, если он есть; иначе сообщение.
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

  /** Источник payload'а: только известные точки входа (LaunchSource), иначе обычный process_text. */
  fun source(origin: String?): String = if (origin == "tile" || origin == "clipboard") origin else "process_text"
}
