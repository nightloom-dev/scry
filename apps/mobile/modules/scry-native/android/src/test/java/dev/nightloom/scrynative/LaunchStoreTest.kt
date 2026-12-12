package dev.nightloom.scrynative

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LaunchStoreTest {
  @Test fun deadOwnerReferenceIsReleasedByAnyone() = assertTrue(LaunchStore.ownsPayload(null, Any()))

  @Test fun liveOwnerIsReleasedOnlyByItself() {
    val a = Any()
    assertTrue(LaunchStore.ownsPayload(a, a))
    assertFalse(LaunchStore.ownsPayload(a, Any()))
  }
}
