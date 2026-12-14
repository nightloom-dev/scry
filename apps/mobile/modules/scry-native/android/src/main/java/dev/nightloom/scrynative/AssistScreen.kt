package dev.nightloom.scrynative

/**
  * AssistStructure node without Android types (the pure traversal runs in JUnit). Coordinates match ViewNode:
  * left/top are relative to the parent, the parent scroll is subtracted when descending to children.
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

// Screen tree to ScreenText to the assist source payload. Text of another app's screen is never logged or written to disk.
object AssistScreen {
  private const val MAX_TEXT = 4000
  private const val MAX_TEXTS = 500

  // android.text.InputType: class 0xf, variation 0xff0.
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

  /** Visible non-empty texts in traversal order; passwords and hidden subtrees are skipped. */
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

  /** Screen entity (chips sit in the bottom card, the position in the text is not needed). */
  data class Located(val ref: Map<String, Any?>)

  /** Entities per text (each node separately), duplicates collapsed (first one stays). No PostTime. */
  fun located(texts: List<Map<String, Any?>>): List<Located> {
    val seen = HashSet<Map<String, Any?>>()
    val out = ArrayList<Located>()
    for (t in texts) {
      for (e in EntityGrammar.extractEntities(t["text"] as String)) {
        if (e is ExtractedEntity.PostTime) continue
        val ref = entityRef(e)
        if (seen.add(ref)) out.add(Located(ref))
      }
    }
    return out
  }

  /** One entity on screen is also put in `entity` (straight to X-Ray); otherwise JS decides from `screen.texts` (picker/hint). */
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
      // same as toEntityInputs (TS): OCR candidate has value = first variant, the rest go to ocrVariants
      val vs = e.ocrVariants ?: listOf(e.value)
      buildMap<String, Any?> { put("kind", "address"); put("value", vs[0]); if (vs.size > 1) put("ocrVariants", vs.drop(1)) }
    }
    is ExtractedEntity.Truncated -> mapOf("kind" to "truncated", "prefix" to e.prefix, "suffix" to e.suffix)
    is ExtractedEntity.Ticker -> mapOf("kind" to "ticker", "symbol" to e.symbol)
    is ExtractedEntity.Link -> mapOf("kind" to "link", "url" to e.url)
    is ExtractedEntity.PostTime -> error("not an entity input")
  }
}
