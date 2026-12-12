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
}
