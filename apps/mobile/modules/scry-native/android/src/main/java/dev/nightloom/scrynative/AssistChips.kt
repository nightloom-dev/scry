package dev.nightloom.scrynative

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL

// Assistant chips. The colour comes from POST /v1/resolve/quick (native HTTP, <= 1 s); no answer means grey.
// Only entities (EntityInput) go to the server, never the screen text; nothing from the screen is logged.
object AssistChips {
  const val MAX_ENTITIES = 20 // ResolveQuickRequest.entities.max (packages/shared/src/api/xray.ts)
  const val TIMEOUT_MS = 1000
  const val PATH = "/v1/resolve/quick" // routes.ts resolveQuick
  val LEVELS = listOf("CLEAN", "CAUTION", "DANGER") // Level (common.ts)

  /** Chip label: address `9hTw…kL3b`, truncated `prefix…suffix`, ticker `$QUILL`, link host. */
  fun label(ref: Map<String, Any?>): String = when (ref["kind"]) {
    "address" -> shortMint(ref["value"] as String)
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

  /** ResolveQuickRequest body: entities only, at most [MAX_ENTITIES]. */
  fun requestBody(refs: List<Map<String, Any?>>): String =
    refs.take(MAX_ENTITIES).joinToString(",", prefix = """{"entities":[""", postfix = "]}") { entity(it) }

  private val OBJ = Regex("""\{[^{}]*\}""")
  private val INDEX = Regex(""""index"\s*:\s*(\d+)""")
  private val LEVEL = Regex("\"level\"\\s*:\\s*\"(${LEVELS.joinToString("|")})\"")

  /**
    * Levels by request index from ResolveQuickResponse (`results[{index, mint, level}]`, all objects flat).
    * Missing entry / null level / garbage gives null (grey chip). No org.json: the JVM has none (same as EntityGrammarTest).
   */
  fun parseLevels(json: String, n: Int): List<String?> {
    val out = arrayOfNulls<String>(n)
    for (o in OBJ.findAll(json)) {
      val i = INDEX.find(o.value)?.groupValues?.get(1)?.toIntOrNull() ?: continue
      if (i in 0 until n) out[i] = LEVEL.find(o.value)?.groupValues?.get(1)
    }
    return out.toList()
  }

  /** Context wrapper: session from SessionStore (no session means all grey). Background thread only. */
  fun fetchLevels(c: Context, refs: List<Map<String, Any?>>): List<String?> {
    val s = runCatching { SessionStore.load(c) }.getOrNull() ?: return List(refs.size) { null }
    return fetchLevels(s.apiBase, s.installToken, refs)
  }

  /** Blocking call, background thread only. Any error, timeout or non-2xx gives all grey. */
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
        if ((System.nanoTime() - t0) / 1_000_000 > TIMEOUT_MS) return none // later than 1 s: already grey
        parseLevels(body, sent.size) + List(refs.size - sent.size) { null }
      } finally {
        conn.disconnect()
      }
    }.getOrDefault(none)
  }
}

