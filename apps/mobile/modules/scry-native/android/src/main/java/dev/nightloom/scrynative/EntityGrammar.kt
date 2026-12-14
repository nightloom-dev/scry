package dev.nightloom.scrynative

import java.util.regex.Matcher
import java.util.regex.Pattern

/**
 * Kotlin copy of the entity grammar for the native assistant session without JS.
 * Reference: packages/shared/src/entities.ts; parity via the shared vectors test-vectors/entities.json
 * (EntityGrammarTest). Change one side, change the other. Pure Kotlin, no Android API.
 */
sealed class ExtractedEntity {
  abstract val start: Int
  abstract val end: Int

  data class Address(override val start: Int, override val end: Int, val value: String, val ocrVariants: List<String>? = null) : ExtractedEntity()
  data class Truncated(override val start: Int, override val end: Int, val prefix: String, val suffix: String) : ExtractedEntity()
  data class Ticker(override val start: Int, override val end: Int, val symbol: String, val dollar: Boolean) : ExtractedEntity()
  data class Link(override val start: Int, override val end: Int, val url: String) : ExtractedEntity()

  /** Hint for Post-Time Alignment only; it is not in EntityInput. */
  data class PostTime(override val start: Int, override val end: Int, val value: String) : ExtractedEntity()
}

object EntityGrammar {
  private const val B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
  private const val B58_RE = "[1-9A-HJ-NP-Za-km-z]"
  private const val NO_ALNUM_BEFORE = "(?<![A-Za-z0-9])"
  private const val NO_ALNUM_AFTER = "(?![A-Za-z0-9])"

  // Android: java.util.regex is ICU, \w\d\s are Unicode there, so use explicit ASCII classes only.
  // Limitation: CASE_INSENSITIVE on ICU folds ſ->s and K (U+212A)->k (homoglyphs, the server would see another host);
  // the full fix is LINK_RE without the flag, run over an ASCII-lowercased copy of the same length.
  private const val WS = " \\t\\n\\u000b\\f\\r\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"
  private const val NOT_WS = "[^$WS]"

  /** Base58 -> exactly 32 bytes (leading "1" = zero bytes). */
  fun isBase58Pubkey(s: String): Boolean {
    if (s.length < 32 || s.length > 44) return false
    val bytes = ArrayList<Int>() // little-endian
    for (ch in s) {
      var carry = B58.indexOf(ch)
      if (carry < 0) return false
      for (i in bytes.indices) {
        carry += bytes[i] * 58
        bytes[i] = carry and 0xff
        carry = carry shr 8
      }
      while (carry > 0) {
        bytes.add(carry and 0xff)
        carry = carry shr 8
      }
    }
    var zeros = 0
    while (zeros < s.length && s[zeros] == '1') zeros++
    return zeros + bytes.size == 32
  }

  private val CONFUSABLE = mapOf('0' to "oD", 'O' to "oDQ", 'I' to "1iLj", 'l' to "1iL")
  private const val MAX_VARIANTS = 64
  private const val MAX_SUBST = 3

  /** Variants of a 32-44 char string that failed base58->32 bytes; order as in TS. */
  fun ocrVariants(s: String): List<String> {
    if (s.length < 32 || s.length > 44 || isBase58Pubkey(s)) return emptyList()
    val pos = s.indices.filter { CONFUSABLE.containsKey(s[it]) }
    if (pos.isEmpty() || pos.size > MAX_SUBST) return emptyList()
    var cur = listOf(s)
    for (i in pos) {
      val repl = CONFUSABLE.getValue(s[i])
      cur = cur.flatMap { v -> repl.map { r -> v.substring(0, i) + r + v.substring(i + 1) } }
    }
    return cur.filter { isBase58Pubkey(it) }.take(MAX_VARIANTS)
  }

  private const val HOSTS =
    "geckoterminal\\.com|coingecko\\.com|dexscreener\\.com|birdeye\\.so|solscan\\.io|explorer\\.solana\\.com|pump\\.fun|meteora\\.ag|raydium\\.io|jup\\.ag|dial\\.to"

  // 1 - solana:/solana-action:; 2 - scheme; 3 - host; 4 - path/query.
  private val LINK_RE = Pattern.compile(
    "((?<![A-Za-z0-9_.-])solana(?:-action)?:$NOT_WS+)|(?<![A-Za-z0-9_@.-])(https?://)?((?:[a-z0-9-]+\\.)*(?:$HOSTS))(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_])([/?#]$NOT_WS*)?",
    Pattern.CASE_INSENSITIVE,
  )
  private val TRAIL = Pattern.compile("[.,;:!?)\\]}'\"»…]+\\z")
  private val TRUNC_RE = Pattern.compile("$NO_ALNUM_BEFORE($B58_RE{3,8})(…|\\.{2,3}|\\*{2,})($B58_RE{3,8})$NO_ALNUM_AFTER")
  private val CAND_RE = Pattern.compile("$NO_ALNUM_BEFORE[A-Za-z0-9]{32,44}$NO_ALNUM_AFTER")
  private val TICKER_RE = Pattern.compile("(?<![A-Za-z0-9_$])\\$([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9_])")
  private val TIME_RES = listOf(
    Pattern.compile("(?<![0-9:])(?:[01]?[0-9]|2[0-3]):[0-5][0-9](?![0-9:])"),
    Pattern.compile("(?<![\\p{L}\\p{N}])[0-9]+[$WS]?(?:m|min|h|hr|d)(?![\\p{L}\\p{N}])", Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE),
    Pattern.compile("(?<![\\p{L}\\p{N}])(?:вчера|yesterday)(?![\\p{L}\\p{N}])", Pattern.CASE_INSENSITIVE or Pattern.UNICODE_CASE),
  )
  private val AMOUNT = Pattern.compile("\\$[0-9][A-Za-z0-9_.,]*")
  private val COINS_SLUG = Pattern.compile("/coins/([A-Za-z][A-Za-z0-9]{1,14})(?=[/?#]|\\z)")
  private val QUERY_TICKER = Pattern.compile("[?&](?:symbol|ticker)=([A-Za-z][A-Za-z0-9]{1,14})(?![A-Za-z0-9])", Pattern.CASE_INSENSITIVE)
  private val COINGECKO = Pattern.compile("coingecko\\.com", Pattern.CASE_INSENSITIVE)

  private fun blank(s: String, a: Int, b: Int) = s.substring(0, a) + " ".repeat(b - a) + s.substring(b)

  // Like matchAll in JS: iteration runs over a snapshot of the string, edits to rest inside the loop do not change it.
  private inline fun Pattern.forEachMatch(s: String, f: (Matcher) -> Unit) {
    val m = matcher(s)
    while (m.find()) f(m)
  }

  /** Ticker from a link: coingecko /coins/<slug>, query symbol=/ticker=. */
  private fun linkTickerHints(url: String): List<String> {
    val hints = ArrayList<String>()
    val sm = COINS_SLUG.matcher(url)
    if (sm.find() && COINGECKO.matcher(url).find()) hints.add(sm.group(1)!!)
    QUERY_TICKER.forEachMatch(url) { hints.add(it.group(1)!!) }
    return hints
  }

  fun extractEntities(text: String): List<ExtractedEntity> {
    val out = ArrayList<ExtractedEntity>()
    var rest = text // consumed fragments are blanked with spaces, positions are kept
    val hints = LinkedHashSet<String>()

    LINK_RE.forEachMatch(text) { m ->
      val g1 = m.group(1)
      if (g1 != null && !g1.startsWith("solana")) return@forEachMatch // schemes are lowercase only
      val raw = TRAIL.matcher(m.group()).replaceFirst("")
      // Without a scheme a link counts only with a path: a bare "pump.fun" in text is not a link.
      if (g1 == null && m.group(2) == null && raw.length <= m.group(3)!!.length) return@forEachMatch
      val url = if (g1 != null || m.group(2) != null) raw else "https://$raw"
      out.add(ExtractedEntity.Link(m.start(), m.start() + raw.length, url))
      for (h in linkTickerHints(url)) hints.add(h.lowercase())
      rest = blank(rest, m.start(), m.start() + raw.length)
    }

    CAND_RE.forEachMatch(rest) { m ->
      val c = m.group()
      val start = m.start()
      val end = m.end()
      if (isBase58Pubkey(c)) {
        out.add(ExtractedEntity.Address(start, end, c))
      } else if (c.any { it in '0'..'9' }) {
        // OCR candidate: at least one digit rules out long words.
        val v = ocrVariants(c)
        if (v.isEmpty()) return@forEachMatch
        out.add(ExtractedEntity.Address(start, end, c, v))
      } else {
        return@forEachMatch
      }
      rest = blank(rest, start, end)
    }

    TRUNC_RE.forEachMatch(rest) { m ->
      // Prose like "wait...what" is rejected: needs a digit or a capital letter.
      val p = m.group(1)!!
      val q = m.group(3)!!
      if ((p + q).none { it in '0'..'9' || it in 'A'..'Z' }) return@forEachMatch
      out.add(ExtractedEntity.Truncated(m.start(), m.end(), p, q))
      rest = blank(rest, m.start(), m.end())
    }

    val seen = HashSet<String>()
    TICKER_RE.forEachMatch(rest) { m ->
      val symbol = m.group(1)!!
      if (!seen.add(symbol.lowercase())) return@forEachMatch
      out.add(ExtractedEntity.Ticker(m.start(), m.end(), symbol, true))
      rest = blank(rest, m.start(), m.end())
    }
    // Without "$": only a word that matches a ticker from a link in the same text.
    for (h in hints) {
      if (h in seen) continue
      val m = Pattern.compile("(?<![A-Za-z0-9_$])$h(?![A-Za-z0-9_])", Pattern.CASE_INSENSITIVE).matcher(rest)
      if (m.find()) {
        seen.add(h)
        out.add(ExtractedEntity.Ticker(m.start(), m.end(), m.group(), false))
      }
    }

    // "$5m" amounts are not time
    val sb = StringBuffer()
    val am = AMOUNT.matcher(rest)
    while (am.find()) am.appendReplacement(sb, " ".repeat(am.group().length))
    am.appendTail(sb)
    val timeText = sb.toString()
    for (re in TIME_RES) re.forEachMatch(timeText) { m -> out.add(ExtractedEntity.PostTime(m.start(), m.end(), m.group())) }

    return out.sortedWith(compareBy({ it.start }, { it.end }))
  }
}
