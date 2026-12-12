package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress

class AssistChipsTest {
  private val mint = "So11111111111111111111111111111111111111112"
  private fun leaf(t: String, b: List<Int>) = AssistNode(text = t, left = b[0], top = b[1], width = b[2] - b[0], height = b[3] - b[1])

  @Test fun colorsByLevelAndGreyFallback() {
    val c = listOf("CLEAN", "CAUTION", "DANGER").map { AssistChips.color(it) }
    assertEquals(3, c.toSet().size)
    assertEquals(AssistChips.color(null), AssistChips.color("garbage"))
    assertTrue(c.none { it == AssistChips.color(null) })
    assertEquals(4, listOf("CLEAN", "CAUTION", "DANGER", null).map { AssistChips.glyph(it) }.toSet().size) // не только цветом
  }

  @Test fun placeAboveTextThenBelowThenClamped() {
    assertEquals(100 to 160, AssistChips.place(listOf(100, 200, 300, 230), 50, 40, 1080, 2400, 0, 0))
    assertEquals(100 to 230, AssistChips.place(listOf(100, 20, 300, 230), 50, 40, 1080, 2400, 0, 0)) // нет места сверху
    assertEquals(1030 to 160, AssistChips.place(listOf(1070, 200, 1200, 230), 50, 40, 1080, 2400, 0, 0)) // правый край
    assertEquals(0 to 2360, AssistChips.place(listOf(-30, 2430, 10, 2500), 50, 40, 1080, 2400, 0, 0)) // слева/снизу
    assertEquals(90 to 140, AssistChips.place(listOf(100, 200, 300, 230), 50, 40, 1080, 2400, 10, 20)) // отступ окна
  }

  @Test fun locatedKeepsBoundsPerNodeAndDedupes() {
    val a = listOf(10, 20, 400, 60)
    val b = listOf(10, 300, 400, 340)
    val texts = AssistScreen.collect(listOf(AssistNode(children = listOf(leaf("mint $mint", a), leaf("\$BONK", b), leaf("again $mint", b)))))
    val loc = AssistScreen.located(texts)
    assertEquals(listOf(mapOf("kind" to "address", "value" to mint), mapOf("kind" to "ticker", "symbol" to "BONK")), loc.map { it.ref })
    assertEquals(listOf(a, b), loc.map { it.bounds })
  }

  @Test fun requestCarriesOnlyEntitiesAndIsCapped() {
    val refs = listOf(
      mapOf("kind" to "address", "value" to mint, "ocrVariants" to listOf("A\"b")),
      mapOf("kind" to "truncated", "prefix" to "So11", "suffix" to "1112"),
      mapOf("kind" to "ticker", "symbol" to "BONK"),
      mapOf("kind" to "link", "url" to "https://x.y/?q=\\1\n"),
    )
    assertEquals(
      """{"entities":[{"kind":"address","value":"$mint","ocrVariants":["A\"b"]},{"kind":"truncated","prefix":"So11","suffix":"1112"},""" +
        """{"kind":"ticker","symbol":"BONK"},{"kind":"link","url":"https://x.y/?q=\\1\u000a"}]}""",
      AssistChips.requestBody(refs),
    )
    val many = List(25) { mapOf<String, Any?>("kind" to "ticker", "symbol" to "T$it") }
    assertEquals(20, Regex("\"kind\"").findAll(AssistChips.requestBody(many)).count())
  }

  @Test fun parsesLevelsByIndexAndIgnoresJunk() {
    val json = """{"results":[{"index":1,"mint":"$mint","level":"DANGER"},{"index":0,"mint":null,"level":null},{"index":2,"mint":"x","level":"WEIRD"},{"index":9,"level":"CLEAN"}]}"""
    assertEquals(listOf(null, "DANGER", null), AssistChips.parseLevels(json, 3))
    assertEquals(listOf<String?>(null, null), AssistChips.parseLevels("not json", 2))
  }

  @Test fun parserHandlesPrettyPrintKeyOrderAndNesting() {
    val pretty = """
      {
        "results": [
          { "level": "CAUTION", "mint": "$mint",
            "index": 1 },
          { "index": 0, "mint": null, "meta": { "level": "CLEAN" }, "level": null }
        ]
      }
    """
    assertEquals(listOf<String?>(null, "CAUTION"), AssistChips.parseLevels(pretty, 2))
  }

  // Настоящий HTTP: JDK HttpServer на loopback. Поведение таймаута/ошибки/успеха проверяем без моков.
  private fun withServer(status: Int, body: String, delayMs: Long = 0, check: (String, String?, String) -> Unit = { _, _, _ -> }, f: (String) -> Unit) {
    val srv = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    srv.createContext("/") { ex ->
      val req = ex.requestBody.readBytes().toString(Charsets.UTF_8)
      check(ex.requestURI.path, ex.requestHeaders.getFirst(IncidentAck.INSTALL_HEADER), req)
      if (delayMs > 0) Thread.sleep(delayMs)
      val b = body.toByteArray()
      try {
        ex.sendResponseHeaders(status, b.size.toLong())
        ex.responseBody.use { it.write(b) }
      } catch (_: java.io.IOException) { // клиент уже ушёл по таймауту
      }
    }
    srv.start()
    try { f("http://127.0.0.1:${srv.address.port}/") } finally { srv.stop(0) }
  }

  private val two = listOf(mapOf<String, Any?>("kind" to "ticker", "symbol" to "A"), mapOf<String, Any?>("kind" to "ticker", "symbol" to "B"))

  @Test fun fetchGivesLevelsAndSendsTokenToResolveQuick() {
    var path = ""; var token: String? = null; var req = ""
    withServer(200, """{"results":[{"index":1,"mint":null,"level":"DANGER"}]}""", check = { p, t, r -> path = p; token = t; req = r }) { base ->
      assertEquals(listOf(null, "DANGER"), AssistChips.fetchLevels(base, "tok", two))
    }
    assertEquals(AssistChips.PATH, path)
    assertEquals("tok", token)
    assertEquals(AssistChips.requestBody(two), req)
  }

  @Test fun fetchServerErrorGivesAllGrey() = withServer(500, "{}") { base ->
    assertEquals(listOf<String?>(null, null), AssistChips.fetchLevels(base, "t", two))
  }

  @Test fun fetchTimeoutGivesAllGrey() = withServer(200, """{"results":[{"index":0,"mint":null,"level":"CLEAN"}]}""", delayMs = 1500) { base ->
    assertEquals(listOf<String?>(null, null), AssistChips.fetchLevels(base, "t", two))
  }
}
