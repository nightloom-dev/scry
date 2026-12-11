package dev.nightloom.scrynative

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/** §4.2 PermissionStatus / PermissionKind. */
object Permissions {
  const val GRANTED = "granted"
  const val DENIED = "denied"
  const val UNAVAILABLE = "unavailable"
  val KINDS = listOf("notifications", "overlay", "fullScreenIntent", "dnd", "batteryOptimization", "assistant")

  /** null = на этой версии Android проверка невозможна. Чистая функция для JUnit. */
  fun status(granted: Boolean?): String = when (granted) {
    null -> UNAVAILABLE
    true -> GRANTED
    false -> DENIED
  }

  fun statusAll(c: Context): Map<String, String> = KINDS.associateWith { status(isGranted(c, it)) }

  fun isGranted(c: Context, kind: String): Boolean? = when (kind) {
    "notifications" -> NotificationManagerCompat.from(c).areNotificationsEnabled()
    "overlay" -> Settings.canDrawOverlays(c)
    // До API 34 право выдаётся манифестом при установке.
    "fullScreenIntent" ->
      if (Build.VERSION.SDK_INT >= 34) c.getSystemService(NotificationManager::class.java).canUseFullScreenIntent() else true
    "dnd" -> c.getSystemService(NotificationManager::class.java).isNotificationPolicyAccessGranted
    "batteryOptimization" -> c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)
    "assistant" ->
      if (Build.VERSION.SDK_INT >= 29) c.getSystemService(RoleManager::class.java).let {
        if (!it.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) null else it.isRoleHeld(RoleManager.ROLE_ASSISTANT)
      } else null
    else -> null
  }

  /** Системный экран/диалог запроса. */
  fun request(a: Activity, kind: String) {
    val pkg = Uri.parse("package:${a.packageName}")
    val i: Intent = when (kind) {
      "notifications" -> {
        val asked = a.getSharedPreferences("scry_perm", Context.MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= 33 && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
          // после отказов диалог больше не покажется — ведём в настройки приложения
          !(asked.getBoolean("notifAsked", false) && !a.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS))
        ) {
          asked.edit().putBoolean("notifAsked", true).apply()
          a.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
          return
        }
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, a.packageName)
      }
      "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkg)
      "fullScreenIntent" ->
        if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg) else return
      "dnd" -> Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
      "batteryOptimization" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)
      // Роль ASSISTANT не requestable через RoleManager — выбор ассистента только в системных настройках.
      "assistant" -> Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)
      else -> return
    }
    a.startActivity(i)
  }
}
