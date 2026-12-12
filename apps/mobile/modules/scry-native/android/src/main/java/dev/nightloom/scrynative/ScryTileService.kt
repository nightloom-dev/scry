package dev.nightloom.scrynative

import android.app.PendingIntent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/** §4.3.4 / ADR-0023: плитка Quick Settings. Нажатие → ClipboardProbeActivity; долгое — alias MainActivity (QS_TILE_PREFERENCES). */
class ScryTileService : TileService() {
  override fun onTileAdded() = Permissions.setTileAdded(this, true)

  override fun onTileRemoved() = Permissions.setTileAdded(this, false)

  override fun onStartListening() {
    val t = qsTile ?: return
    t.state = Tile.STATE_ACTIVE // макет Tile: светлая плитка
    t.label = getString(R.string.scry_tile_label)
    if (Build.VERSION.SDK_INT >= 29) t.subtitle = getString(R.string.scry_tile_subtitle)
    t.icon = Icon.createWithResource(this, R.drawable.scry_ic_notification)
    t.updateTile()
  }

  override fun onClick() {
    if (isLocked) unlockAndRun { launch() } else launch()
  }

  private fun launch() {
    val i = ClipboardProbeActivity.intent(this, "tile")
    if (Build.VERSION.SDK_INT >= 34) {
      startActivityAndCollapse(PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(i)
    }
  }
}
