package dev.nightloom.scrynative

import android.content.Context
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Native incident ack: POST /v1/incidents/{id}/ack, no JS. */
object IncidentAck {
  // Duplicates packages/shared/src/api/auth.ts (INSTALL_HEADER, AUTH_HEADER).
  const val INSTALL_HEADER = "x-install-token"
  const val AUTH_HEADER = "authorization"
  // IncidentAckRequest.action from packages/shared/src/api/incidents.ts
  val ACTIONS = setOf("answer", "decline", "exit_100", "exit_50", "dismiss", "missed")

  data class Req(val url: String, val headers: Map<String, String>, val body: String)

  fun build(s: Session, incidentId: String, action: String): Req {
    require(action in ACTIONS) { "bad ack action" }
    val h = mutableMapOf("content-type" to "application/json", INSTALL_HEADER to s.installToken)
    s.jwt?.let { h[AUTH_HEADER] = "Bearer $it" }
    val id = URLEncoder.encode(incidentId, "UTF-8").replace("+", "%20")
    // action comes from an allowlist, so no escaping is needed
    return Req("${s.apiBase.trimEnd('/')}/v1/incidents/$id/ack", h, """{"action":"$action"}""")
  }

  /** Local alarm.test alarms (id `test-…`) are not sent to the server. */
  fun isLocal(incidentId: String) = isLocalTest(incidentId)

  /** Fire-and-forget on a separate thread (safe to call from the UI thread). */
  fun postAsync(c: Context, incidentId: String, action: String) {
    if (isLocal(incidentId)) return
    val app = c.applicationContext
    Thread { post(app, incidentId, action) }.start()
  }

  /** Blocking call: background thread only. true = 2xx; any error = false (an alarm must not crash). */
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
