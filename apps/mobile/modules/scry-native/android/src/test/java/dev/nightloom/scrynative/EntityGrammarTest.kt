package dev.nightloom.scrynative

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Общие векторы с TS: packages/shared/test-vectors/entities.json (AC-23, §4.4). Без org.json: на JVM его нет. */
class EntityGrammarTest {
  /** Минимальный разбор JSON: массивы, объекты, строки (\uXXXX), boolean, null. */
  private class Json(private val s: String) {
    private var i = 0

    fun parse(): Any? {
      val v = value()
      ws()
      check(i == s.length) { "trailing JSON at $i" }
      return v
    }

    private fun ws() {
      while (i < s.length && s[i].isWhitespace()) i++
    }

    private fun value(): Any? {
      ws()
      return when (val c = s[i]) {
        '[' -> {
          i++
          val l = ArrayList<Any?>()
          ws()
          while (s[i] != ']') {
            l.add(value())
            ws()
            if (s[i] == ',') i++
          }
          i++
          l
        }
        '{' -> {
          i++
          val m = LinkedHashMap<String, Any?>()
          ws()
          while (s[i] != '}') {
            val k = str()
            ws()
            check(s[i++] == ':')
            m[k] = value()
            ws()
            if (s[i] == ',') i++
            ws()
          }
          i++
          m
        }
        '"' -> str()
        't' -> { i += 4; true }
        'f' -> { i += 5; false }
        'n' -> { i += 4; null }
        else -> error("unexpected '$c' at $i")
      }
    }

    private fun str(): String {
      check(s[i++] == '"')
      val b = StringBuilder()
      while (s[i] != '"') {
        val c = s[i++]
        if (c != '\\') {
          b.append(c)
          continue
        }
        val e = s[i++]
        when (e) {
          'n' -> b.append('\n')
          't' -> b.append('\t')
          'r' -> b.append('\r')
          'b' -> b.append('\b')
          'f' -> b.append('\u000c')
          'u' -> {
            b.append(s.substring(i, i + 4).toInt(16).toChar())
            i += 4
          }
          else -> b.append(e) // " \ /
        }
      }
      i++
      return b.toString()
    }
  }

  /** Ищет вектор вверх по дереву от рабочей папки модуля (и от её realpath, если путь — симлинк). */
  private fun vectorsFile(): File {
    val rel = "packages/shared/test-vectors/entities.json"
    val start = File(System.getProperty("user.dir")!!)
    for (base in listOf(start, start.canonicalFile)) {
      var d: File? = base
      while (d != null) {
        val f = File(d, rel)
        if (f.isFile) return f
        d = d.parentFile
      }
    }
    error("$rel не найден выше ${start.path}")
  }

  /** Вид как в векторе: без start/end, ocrVariants только когда есть. */
  private fun ExtractedEntity.toVector(): Map<String, Any?> = when (this) {
    is ExtractedEntity.Address ->
      if (ocrVariants == null) mapOf("kind" to "address", "value" to value)
      else mapOf("kind" to "address", "value" to value, "ocrVariants" to ocrVariants)
    is ExtractedEntity.Truncated -> mapOf("kind" to "truncated", "prefix" to prefix, "suffix" to suffix)
    is ExtractedEntity.Ticker -> mapOf("kind" to "ticker", "symbol" to symbol, "dollar" to dollar)
    is ExtractedEntity.Link -> mapOf("kind" to "link", "url" to url)
    is ExtractedEntity.PostTime -> mapOf("kind" to "post_time", "value" to value)
  }

  @Test fun sharedVectorsMatch() {
    val vectors = Json(vectorsFile().readText(Charsets.UTF_8)).parse() as List<*>
    assertTrue("векторов ≥40", vectors.size >= 40)
    val failures = ArrayList<String>()
    for (v in vectors) {
      val vec = v as Map<*, *>
      val got = EntityGrammar.extractEntities(vec["text"] as String).map { it.toVector() }
      if (got != vec["expect"]) failures.add("${vec["name"]}: expected ${vec["expect"]}, got $got")
    }
    assertTrue(failures.joinToString("\n"), failures.isEmpty())
  }

  @Test fun ocrVariantsEdgeCases() {
    val usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
    assertTrue(EntityGrammar.isBase58Pubkey(usdc))
    assertEquals(emptyList<String>(), EntityGrammar.ocrVariants(usdc))
    assertEquals(emptyList<String>(), EntityGrammar.ocrVariants("O".repeat(45)))
    assertTrue(usdc in EntityGrammar.ocrVariants(usdc.replace("1v", "lv")))
  }
}
