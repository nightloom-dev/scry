package dev.nightloom.scrynative

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL

// §4.3.1 п.5–6: чипы-метки ассистента. Цвет — из POST /v1/resolve/quick (нативный HTTP ≤ 1 с), без ответа — серый.
// §11.3: на сервер уходят только сущности (EntityInput), не текст экрана; в логи — ничего из экрана.
object AssistChips {
  const val MAX_ENTITIES = 20 // ResolveQuickRequest.entities.max (packages/shared/src/api/xray.ts)
  const val TIMEOUT_MS = 1000
  const val PATH = "/v1/resolve/quick" // routes.ts resolveQuick
  val LEVELS = listOf("CLEAN", "CAUTION", "DANGER") // Level (common.ts)

  /** Подпись чипа (макет AssistChips): адрес `9hTw…kL3b`, усечённый `prefix…suffix`, тикер `$QUILL`, ссылка — хост. */
  fun label(ref: Map<String, Any?>): String = when (ref["kind"]) {
    "address" -> (ref["value"] as String).let { if (it.length > 9) it.take(4) + "…" + it.takeLast(4) else it }
    "truncated" -> "${ref["prefix"]}…${ref["suffix"]}"
    "ticker" -> tickerLabel(ref["symbol"] as String)
    else -> (ref["url"] as String).substringAfter("://").substringBefore('/')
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

