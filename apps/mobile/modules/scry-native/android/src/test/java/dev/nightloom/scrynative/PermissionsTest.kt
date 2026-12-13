package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Test

class PermissionsTest {
  @Test fun statusMapping() {
    assertEquals("granted", Permissions.status(true))
    assertEquals("denied", Permissions.status(false))
    assertEquals("unavailable", Permissions.status(null))
    assertEquals(7, Permissions.KINDS.size)
  }

  @Test fun tileAddResult() {
    assertEquals(true, Permissions.tileAdded(android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED))
    assertEquals(true, Permissions.tileAdded(android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED))
    assertEquals(false, Permissions.tileAdded(android.app.StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_NOT_ADDED))
  }
}
