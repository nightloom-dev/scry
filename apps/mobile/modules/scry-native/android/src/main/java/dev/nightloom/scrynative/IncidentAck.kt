package dev.nightloom.scrynative

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Нативный ack инцидента (§4.10 п.7): POST /v1/incidents/{id}/ack, без JS. */
object IncidentAck {
  // Дубль packages/shared/src/api/auth.ts (INSTALL_HEADER, AUTH_HEADER).
  const val INSTALL_HEADER = "x-install-token"
  const val AUTH_HEADER = "authorization"
  // IncidentAckRequest.action из packages/shared/src/api/incidents.ts
  val ACTIONS = setOf("answer", "decline", "exit_100", "exit_50", "dismiss", "missed")

  data class Req(val url: String, val headers: Map<String, String>, val body: String)

  fun build(s: Session, incidentId: String, action: String): Req {
    require(action in ACTIONS) { "bad ack action" }
    val h = mutableMapOf("content-type" to "application/json", INSTALL_HEADER to s.installToken)
    s.jwt?.let { h[AUTH_HEADER] = "Bearer $it" }
    val id = URLEncoder.encode(incidentId, "UTF-8").replace("+", "%20")
    // action из белого списка — экранирование не нужно.
    return Req("${s.apiBase.trimEnd('/')}/v1/incidents/$id/ack", h, """{"action":"$action"}""")
  }

  /** Локальные тревоги alarm.test (id `test-…`) на сервер не уходят. */
  fun isLocal(incidentId: String) = incidentId.startsWith("test-")

  /** Fire-and-forget с отдельного потока (вызов из UI-потока безопасен). */
  fun postAsync(c: Context, incidentId: String, action: String) {
    if (isLocal(incidentId)) return
    val app = c.applicationContext
    Thread { post(app, incidentId, action) }.start()
  }

  /** Блокирующий вызов: только с фонового потока. true = 2xx; любая ошибка = false (тревогу не роняем). */
  fun post(c: Context, incidentId: String, action: String): Boolean = runCatching {
    if (isLocal(incidentId)) return false
    val s = SessionStore.load(c) ?: return false
    val r = build(s, incidentId, action)
    val conn = URL(r.url).openConnection() as HttpURLConnection
    try {
      conn.requestMethod = "POST"
      conn.connectTimeout = 5000
      conn.readTimeout = 5000
      conn.doOutput = true
      r.headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
      conn.outputStream.use { it.write(r.body.toByteArray()) }
      conn.responseCode in 200..299
    } finally {
      conn.disconnect()
    }
  }.getOrDefault(false)
}
