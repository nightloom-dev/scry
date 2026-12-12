package dev.nightloom.scrynative

/**
 * Узел AssistStructure без Android-типов (чистая функция обхода гоняется в JUnit). Координаты — как у ViewNode:
 * left/top относительно родителя, scroll родителя вычитается при переходе к детям.
 */
data class AssistNode(
  val text: String? = null,
  val visible: Boolean = true,
  val inputType: Int = 0,
  val left: Int = 0,
  val top: Int = 0,
  val width: Int = 0,
  val height: Int = 0,
  val scrollX: Int = 0,
  val scrollY: Int = 0,
  val children: List<AssistNode> = emptyList(),
)

// §4.3.1 п.3, 6: дерево экрана → ScreenText → payload источника assist. Текст чужого экрана: не логируем, не пишем на диск.
object AssistScreen {
  private const val MAX_TEXT = 4000
  private const val MAX_TEXTS = 500

  // android.text.InputType: класс 0xf, вариация 0xff0.
  private const val CLASS_TEXT = 0x1
  private const val CLASS_NUMBER = 0x2
  private val TEXT_PASSWORDS = setOf(0x80, 0x90, 0xe0) // PASSWORD, VISIBLE_PASSWORD, WEB_PASSWORD (0x10 — URI)
  private const val NUMBER_PASSWORD = 0x10

  fun isPassword(inputType: Int): Boolean {
    val variation = inputType and 0xff0
    return when (inputType and 0xf) {
      CLASS_TEXT -> variation in TEXT_PASSWORDS
      CLASS_NUMBER -> variation == NUMBER_PASSWORD
      else -> false
    }
  }

  /** Видимые непустые тексты в порядке обхода; пароли и скрытые поддеревья пропускаются. */
  fun collect(roots: List<AssistNode>): List<Map<String, Any?>> {
    val out = ArrayList<Map<String, Any?>>()
    fun walk(n: AssistNode, ox: Int, oy: Int) {
      if (!n.visible || out.size >= MAX_TEXTS) return
      val l = ox + n.left
      val t = oy + n.top
      val s = n.text?.trim()
      if (!s.isNullOrEmpty() && !isPassword(n.inputType)) {
        out.add(mapOf("text" to s.take(MAX_TEXT), "bounds" to listOf(l, t, l + n.width, t + n.height)))
      }
      for (c in n.children) walk(c, l - n.scrollX, t - n.scrollY)
    }
    for (r in roots) walk(r, 0, 0)
    return out
  }

  /** Сущность экрана с ограничивающим прямоугольником текста, где она найдена (координаты экрана). */
  data class Located(val ref: Map<String, Any?>, val bounds: List<Int>)

  /** Сущности по текстам (каждый узел отдельно), одинаковые схлопнуты: первая позиция. Без PostTime. */
  fun located(texts: List<Map<String, Any?>>): List<Located> {
    val seen = HashSet<Map<String, Any?>>()
    val out = ArrayList<Located>()
    for (t in texts) {
      @Suppress("UNCHECKED_CAST") val b = t["bounds"] as List<Int>
      for (e in EntityGrammar.extractEntities(t["text"] as String)) {
        if (e is ExtractedEntity.PostTime) continue
        val ref = entityRef(e)
        if (seen.add(ref)) out.add(Located(ref, b))
      }
    }
    return out
  }

  /** Ровно одна сущность на экране → она же в `entity` (сразу X-Ray); иначе решает JS по `screen.texts` (выбор/подсказка). */
  fun payload(roots: List<AssistNode>, packageName: String?, nowMs: Long): Map<String, Any?> {
    val texts = collect(roots)
    return payloadOf(texts, packageName, nowMs, located(texts).singleOrNull()?.ref)
  }

  fun payloadOf(texts: List<Map<String, Any?>>, packageName: String?, nowMs: Long, entity: Map<String, Any?>?): Map<String, Any?> =
    buildMap {
      put("source", "assist")
      put("screen", buildMap<String, Any?> {
        if (packageName != null) put("packageName", packageName)
        put("texts", texts)
        put("capturedAt", nowMs)
      })
      entity?.let { put("entity", it) }
    }

  private fun entityRef(e: ExtractedEntity): Map<String, Any?> = when (e) {
    is ExtractedEntity.Address -> {
      // как toEntityInputs (TS): OCR-кандидат — value = первый вариант, остальные в ocrVariants
      val vs = e.ocrVariants ?: listOf(e.value)
      buildMap<String, Any?> { put("kind", "address"); put("value", vs[0]); if (vs.size > 1) put("ocrVariants", vs.drop(1)) }
    }
    is ExtractedEntity.Truncated -> mapOf("kind" to "truncated", "prefix" to e.prefix, "suffix" to e.suffix)
    is ExtractedEntity.Ticker -> mapOf("kind" to "ticker", "symbol" to e.symbol)
    is ExtractedEntity.Link -> mapOf("kind" to "link", "url" to e.url)
    is ExtractedEntity.PostTime -> error("not an entity input")
  }
}
