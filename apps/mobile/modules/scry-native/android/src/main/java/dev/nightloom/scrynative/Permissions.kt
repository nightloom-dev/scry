package dev.nightloom.scrynative

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.app.StatusBarManager
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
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
  val KINDS = listOf("notifications", "overlay", "fullScreenIntent", "dnd", "batteryOptimization", "assistant", "tile")

  /** null = the check is impossible on this Android version. Pure function for JUnit. */
  fun status(granted: Boolean?): String = when (granted) {
    null -> UNAVAILABLE
    true -> GRANTED
    false -> DENIED
  }

  fun statusAll(c: Context): Map<String, String> = KINDS.associateWith { status(isGranted(c, it)) }

  fun isGranted(c: Context, kind: String): Boolean? = when (kind) {
    "notifications" -> NotificationManagerCompat.from(c).areNotificationsEnabled()
    "overlay" -> Settings.canDrawOverlays(c)
    // Before API 34 the permission is granted by the manifest at install.
    "fullScreenIntent" ->
      if (Build.VERSION.SDK_INT >= 34) c.getSystemService(NotificationManager::class.java).canUseFullScreenIntent() else true
    "dnd" -> c.getSystemService(NotificationManager::class.java).isNotificationPolicyAccessGranted
    "batteryOptimization" -> c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)
    "assistant" ->
      if (Build.VERSION.SDK_INT >= 29) c.getSystemService(RoleManager::class.java).let {
        if (!it.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) null else it.isRoleHeld(RoleManager.ROLE_ASSISTANT)
      } else null
    // There is no system "tile added" query: remember onTileAdded/onTileRemoved and the requestAddTileService answer.
    "tile" -> c.getSharedPreferences("scry_perm", Context.MODE_PRIVATE).getBoolean("tileAdded", false)
    else -> null
  }

  fun setTileAdded(c: Context, added: Boolean) {
    c.getSharedPreferences("scry_perm", Context.MODE_PRIVATE).edit().putBoolean("tileAdded", added).apply()
  }

  /** System request screen/dialog. */
  fun request(a: Activity, kind: String) {
    val pkg = Uri.parse("package:${a.packageName}")
    val i: Intent = when (kind) {
      "notifications" -> {
        val asked = a.getSharedPreferences("scry_perm", Context.MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= 33 && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
          // after denials the dialog will not show again, so send the user to app settings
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
      // The ASSISTANT role is not requestable via RoleManager: the assistant is chosen only in system settings.
      "assistant" -> Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)
      "tile" -> {
        requestTile(a) {}
        return
      }
      else -> return
    }
    a.startActivity(i)
  }

  /** requestAddTileService answer: the tile is in the panel (added now or already was). Pure function for JUnit. */
  fun tileAdded(result: Int): Boolean =
    result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED || result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED

  /** API 33+: system "add tile" dialog; `done` runs after the flag is written (from the callback). Below that, immediately; the tile can only be added by hand. */
  fun requestTile(a: Activity, done: () -> Unit) {
    if (Build.VERSION.SDK_INT < 33) return done()
    a.getSystemService(StatusBarManager::class.java).requestAddTileService(
      ComponentName(a, ScryTileService::class.java),
      a.getString(R.string.scry_tile_label),
      Icon.createWithResource(a, R.drawable.scry_ic_notification),
      a.mainExecutor,
    ) { r ->
      if (tileAdded(r)) setTileAdded(a, true)
      done()
    }
  }
}
