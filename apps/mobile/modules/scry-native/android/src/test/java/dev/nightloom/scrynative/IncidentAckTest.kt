package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class IncidentAckTest {
  private val s = Session("https://api.scry.dev/", "inst-token-1234567", "jwt.abc", "en")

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

  @Test fun testAlarmsAreLocal() {
    assertEquals(true, IncidentAck.isLocal("test-1"))
    assertEquals(false, IncidentAck.isLocal("inc-1"))
  }
}
