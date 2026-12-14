package dev.nightloom.scrynative

import java.net.URLEncoder
import java.util.Locale

/** Тревога Red Phone; поля как у `AlarmPush` из @scry/shared (все значения — строки FCM data). */
data class AlarmPayload(
  val incidentId: String,
  val level: String,
  val mint: String,
  val symbol: String,
  val logoUrl: String?,
  val reason: String,
  val status: String,
  val statusText: String,
  val tts: String,
  val drill: Boolean,
) {
  val autoExecuted get() = status == "auto_executed"

  fun toExtras(): Map<String, String> = mapOf(
    "incidentId" to incidentId, "level" to level, "mint" to mint, "symbol" to symbol,
    "logoUrl" to (logoUrl ?: ""), "reason" to reason, "status" to status,
    "statusText" to statusText, "tts" to tts, "drill" to if (drill) "1" else "0",
  )

  companion object {
    private val PUSH_KEYS = listOf("incidentId", "level", "mint", "symbol", "reason", "status", "statusText", "tts", "drill")

    /** FCM data (`AlarmPush`): только `type=alarm` с полным набором полей; иначе null (без дефолтов тестовой тревоги). */
    fun fromPush(data: Map<String, String>): AlarmPayload? =
      if (data["type"] == "alarm" && PUSH_KEYS.all { !data[it].isNullOrEmpty() }) fromMap(data) else null

    /** Недостающие поля берутся из значений тестовой тревоги (alarm.test принимает частичный payload). */
    fun fromMap(m: Map<String, Any?>?, nowMs: Long = System.currentTimeMillis()): AlarmPayload {
      fun s(k: String, d: String) = m?.get(k)?.toString()?.takeIf { it.isNotEmpty() } ?: d
      return AlarmPayload(
        incidentId = s("incidentId", "test-$nowMs"),
        level = s("level", "3"),
        mint = s("mint", "TestMint1111111111111111111111111111111111"),
        symbol = s("symbol", "TEST"),
        logoUrl = m?.get("logoUrl")?.toString()?.takeIf { it.isNotEmpty() },
        reason = s("reason", "Liquidity pulled: 92% of the pool removed in 3 blocks"),
        status = s("status", "manual_needed"),
        statusText = s("statusText", "Manual exit needed"),
        tts = s("tts", if (Locale.getDefault().language == "ru") "Это тестовый звонок SCRY. Ваш Red Phone работает." else "This is a test call from SCRY. Your Red Phone works."),
        drill = s("drill", "1") == "1",
      )
    }
  }
}

/** `scry://exit?incident=<id>&pct=<n>` — открывает подпись выхода в приложении. */
fun exitDeepLink(incidentId: String, pct: Int) =
  "scry://exit?incident=${URLEncoder.encode(incidentId, "UTF-8")}&pct=$pct"

/** `scry://incident/<id>` — экран инцидента («Open incident» в пропущенном звонке). */
fun incidentDeepLink(incidentId: String) = "scry://incident/" + URLEncoder.encode(incidentId, "UTF-8").replace("+", "%20")

/** Id уведомления звонка по инциденту (чистое правило, без Android). */
fun callNotificationId(incidentId: String) = incidentId.hashCode()

/** Локальный тест (`alarm.test`): инцидента на сервере нет, открывать нечего. */
fun isLocalTest(incidentId: String) = incidentId.startsWith("test-")

/** Логотип — только https с CDN CoinGecko/GeckoTerminal (A-53): без трекинг-пикселей и запросов в LAN. */
fun isLogoUrlAllowed(url: String?): Boolean {
  val u = runCatching { java.net.URI(url ?: return false) }.getOrNull() ?: return false
  val host = u.host?.lowercase() ?: return false
  if (!u.scheme.equals("https", ignoreCase = true)) return false
  return listOf("coingecko.com", "geckoterminal.com").any { host == it || host.endsWith(".$it") }
}

const val LOGO_MAX_DIM = 4096

/** inSampleSize (степень двойки) под сторону targetPx; null — размеры невалидны или > LOGO_MAX_DIM. */
fun logoSampleSize(w: Int, h: Int, targetPx: Int): Int? {
  if (w <= 0 || h <= 0 || w > LOGO_MAX_DIM || h > LOGO_MAX_DIM) return null
  var s = 1
  while (minOf(w, h) / (s * 2) >= targetPx) s *= 2
  return s
}
