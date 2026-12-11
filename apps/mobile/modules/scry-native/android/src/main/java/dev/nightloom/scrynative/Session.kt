package dev.nightloom.scrynative

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/** setSession (§4.2): данные для нативных HTTP-вызовов без JS (§4.10 п.7). Хранится зашифрованно. */
data class Session(val apiBase: String, val installToken: String, val jwt: String?, val locale: String)

object SessionStore {
  fun save(c: Context, s: Session) {
    prefs(c).edit()
      .putString("apiBase", s.apiBase).putString("installToken", s.installToken)
      .putString("jwt", s.jwt).putString("locale", s.locale).apply()
  }

  fun load(c: Context): Session? {
    val p = prefs(c)
    val base = p.getString("apiBase", null) ?: return null
    val install = p.getString("installToken", null) ?: return null
    return Session(base, install, p.getString("jwt", null), p.getString("locale", null) ?: "en")
  }

  private const val FILE = "scry_session"

  private fun create(c: Context) = EncryptedSharedPreferences.create(
    c, FILE, MasterKey.Builder(c).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
  )

  // Файл мог прийти из бэкапа на другое устройство (ключ Keystore не переносится): пересоздаём.
  @Synchronized // answer + exit одновременно: catch не должен удалять живую сессию
  private fun prefs(c: Context) = try {
    create(c)
  } catch (e: Exception) {
    c.deleteSharedPreferences(FILE)
    create(c)
  }
}
