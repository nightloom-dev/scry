package dev.nightloom.scrynative

import android.content.Context
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL

// §4.3.1 п.5–6: чипы-метки ассистента. Цвет — из POST /v1/resolve/quick (нативный HTTP ≤ 1 с), без ответа — серый.
// §11.3: на сервер уходят только сущности (EntityInput), не текст экрана; в логи — ничего из экрана.
object AssistChips {
  const val MAX_ENTITIES = 20 // ResolveQuickRequest.entities.max (packages/shared/src/api/xray.ts)
  const val TIMEOUT_MS = 1000
  const val PATH = "/v1/resolve/quick" // routes.ts resolveQuick
  val LEVELS = listOf("CLEAN", "CAUTION", "DANGER") // Level (common.ts)

  fun color(level: String?): Int = when (level) {
    "CLEAN" -> 0xFF2E7D32.toInt()
    "CAUTION" -> 0xFFF9A825.toInt()
    "DANGER" -> 0xFFC62828.toInt()
    else -> 0xFF757575.toInt() // нет ответа / mint не найден
  }

  /** Знак дублирует цвет (не только цветом). */
  fun glyph(level: String?): String = when (level) {
    "CLEAN" -> "✓"
    "CAUTION" -> "!"
    "DANGER" -> "✕"
    else -> "?"
  }

  /**
   * Левый верхний угол чипа в координатах окна: над текстом, у верхнего края — под ним; внутри области.
   * [bounds] — экранные [l, t, r, b]; [offX]/[offY] — позиция окна на экране.
   */
  fun place(bounds: List<Int>, w: Int, h: Int, areaW: Int, areaH: Int, offX: Int, offY: Int): Pair<Int, Int> {
    var y = bounds[1] - offY - h
    if (y < 0) y = bounds[3] - offY
    val x = bounds[0] - offX
    return x.coerceIn(0, maxOf(0, areaW - w)) to y.coerceIn(0, maxOf(0, areaH - h))
  }

  private fun esc(s: String) = buildString {
    for (c in s) when {
      c == '"' -> append("\\\"")
      c == '\\' -> append("\\\\")
      c < ' ' -> append("\\u%04x".format(c.code))
      else -> append(c)
    }
  }

  private fun str(s: String) = "\"${esc(s)}\""

  private fun entity(r: Map<String, Any?>): String = when (r["kind"]) {
    "address" -> {
      val vs = (r["ocrVariants"] as? List<*>)?.joinToString(",", prefix = ",\"ocrVariants\":[", postfix = "]") { str(it as String) } ?: ""
      """{"kind":"address","value":${str(r["value"] as String)}$vs}"""
    }
    "truncated" -> """{"kind":"truncated","prefix":${str(r["prefix"] as String)},"suffix":${str(r["suffix"] as String)}}"""
    "ticker" -> """{"kind":"ticker","symbol":${str(r["symbol"] as String)}}"""
    else -> """{"kind":"link","url":${str(r["url"] as String)}}"""
  }

  /** Тело ResolveQuickRequest: только сущности, не больше [MAX_ENTITIES]. */
  fun requestBody(refs: List<Map<String, Any?>>): String =
    refs.take(MAX_ENTITIES).joinToString(",", prefix = """{"entities":[""", postfix = "]}") { entity(it) }

  private val OBJ = Regex("""\{[^{}]*\}""")
  private val INDEX = Regex(""""index"\s*:\s*(\d+)""")
  private val LEVEL = Regex("\"level\"\\s*:\\s*\"(${LEVELS.joinToString("|")})\"")

  /**
   * Уровни по индексу запроса из ResolveQuickResponse (`results[{index, mint, level}]`, все объекты плоские).
   * Нет записи / level null / мусор → null (серый чип). Без org.json: на JVM его нет (как в EntityGrammarTest).
   */
  fun parseLevels(json: String, n: Int): List<String?> {
    val out = arrayOfNulls<String>(n)
    for (o in OBJ.findAll(json)) {
      val i = INDEX.find(o.value)?.groupValues?.get(1)?.toIntOrNull() ?: continue
      if (i in 0 until n) out[i] = LEVEL.find(o.value)?.groupValues?.get(1)
    }
    return out.toList()
  }

  /** Контекстная обёртка: сессия из SessionStore (нет сессии → все серые). Только с фонового потока. */
  fun fetchLevels(c: Context, refs: List<Map<String, Any?>>): List<String?> {
    val s = runCatching { SessionStore.load(c) }.getOrNull() ?: return List(refs.size) { null }
    return fetchLevels(s.apiBase, s.installToken, refs)
  }

  /** Блокирующий вызов, только с фонового потока. Любая ошибка/таймаут/не-2xx → все серые. */
  fun fetchLevels(apiBase: String, installToken: String, refs: List<Map<String, Any?>>): List<String?> {
    val sent = refs.take(MAX_ENTITIES)
    val none = List(refs.size) { null }
    if (sent.isEmpty()) return none
    return runCatching {
      val t0 = System.nanoTime()
      val conn = URL("${apiBase.trimEnd('/')}$PATH").openConnection() as HttpURLConnection
      try {
        conn.requestMethod = "POST"
        conn.connectTimeout = TIMEOUT_MS
        conn.readTimeout = TIMEOUT_MS
        conn.doOutput = true
        conn.setRequestProperty("content-type", "application/json")
        conn.setRequestProperty(IncidentAck.INSTALL_HEADER, installToken)
        conn.outputStream.use { it.write(requestBody(sent).toByteArray()) }
        if (conn.responseCode !in 200..299) return none
        val body = conn.inputStream.use { it.readBytes() }.toString(Charsets.UTF_8)
        if ((System.nanoTime() - t0) / 1_000_000 > TIMEOUT_MS) return none // позже 1 с — уже серые
        parseLevels(body, sent.size) + List(refs.size - sent.size) { null }
      } finally {
        conn.disconnect()
      }
    }.getOrDefault(none)
  }
}

/** Слой чипов поверх экрана: чип стоит у bounds своей сущности ([AssistChips.place]). Тап по пустому месту — [onDismiss]. */
class ChipLayer(ctx: Context, onDismiss: () -> Unit) : FrameLayout(ctx) {
  private class Chip(val view: TextView, val bounds: List<Int>)

  private val chips = ArrayList<Chip>()
  private val dp = ctx.resources.displayMetrics.density

  init {
    setBackgroundColor(0x66000000)
    setOnClickListener { onDismiss() }
  }

  fun setChips(items: List<AssistScreen.Located>, onTap: (Int) -> Unit) {
    removeAllViews()
    chips.clear()
    items.forEachIndexed { i, it ->
      val v = TextView(context).apply {
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        textSize = 16f
        minWidth = (48 * dp).toInt()
        minHeight = (40 * dp).toInt() // цель касания ≥ 40dp
        setOnClickListener { onTap(i) }
      }
      chips.add(Chip(v, it.bounds))
      addView(v)
      setLevel(i, null)
    }
  }

  fun setLevel(i: Int, level: String?) {
    val v = chips.getOrNull(i)?.view ?: return
    v.text = AssistChips.glyph(level)
    v.contentDescription = context.getString(
      when (level) {
        "CLEAN" -> R.string.scry_chip_clean
        "CAUTION" -> R.string.scry_chip_caution
        "DANGER" -> R.string.scry_chip_danger
        else -> R.string.scry_chip_unknown
      },
    )
    v.background = GradientDrawable().apply { cornerRadius = 20 * dp; setColor(AssistChips.color(level)) }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val loc = IntArray(2)
    getLocationOnScreen(loc)
    for (c in chips) {
      c.view.measure(View.MeasureSpec.UNSPECIFIED, View.MeasureSpec.UNSPECIFIED)
      val w = c.view.measuredWidth
      val h = c.view.measuredHeight
      val (x, y) = AssistChips.place(c.bounds, w, h, r - l, b - t, loc[0], loc[1])
      c.view.layout(x, y, x + w, y + h)
    }
  }
}
