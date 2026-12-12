package dev.nightloom.scrynative

import java.net.URLEncoder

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
        tts = s("tts", "Alarm. Test token liquidity is being pulled. Exit now."),
        drill = s("drill", "1") == "1",
      )
    }
  }
}

/** `scry://exit?incident=<id>&pct=<n>` — открывает подпись выхода в приложении. */
fun exitDeepLink(incidentId: String, pct: Int) =
  "scry://exit?incident=${URLEncoder.encode(incidentId, "UTF-8")}&pct=$pct"

/** Логотип грузим только по https (§4.10.3): http и прочие схемы отбрасываются. */
fun isLogoUrlAllowed(url: String?) = url != null && url.startsWith("https://", ignoreCase = true) && url.length > 8
