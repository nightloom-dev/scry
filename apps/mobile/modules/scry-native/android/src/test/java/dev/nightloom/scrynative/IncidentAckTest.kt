package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class IncidentAckTest {
  private val s = Session("https://api.scry.dev/", "inst-token-1234567", "jwt.abc", "ru")

  @Test fun buildsUrlHeadersBody() {
    val r = IncidentAck.build(s, "inc 1", "exit_50")
    assertEquals("https://api.scry.dev/v1/incidents/inc%201/ack", r.url)
    assertEquals("Bearer jwt.abc", r.headers["authorization"])
    assertEquals("inst-token-1234567", r.headers["x-install-token"])
    assertEquals("""{"action":"exit_50"}""", r.body)
  }

  @Test fun noJwtNoAuthHeader() {
    assertNull(IncidentAck.build(s.copy(jwt = null), "i", "dismiss").headers["authorization"])
  }

  @Test(expected = IllegalArgumentException::class) fun rejectsUnknownAction() {
    IncidentAck.build(s, "i", "nope")
  }

  @Test fun statusMapping() {
    assertEquals("granted", Perm.status(true))
    assertEquals("denied", Perm.status(false))
    assertEquals("unavailable", Perm.status(null))
    assertEquals(6, Perm.KINDS.size)
  }
}
