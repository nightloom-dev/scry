package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Test

class SheetMotionTest {
  // s-sheet из docs/design/v2/SheetLoading.dc.html: cubic-bezier(0.2, 0.8, 0.2, 1), въезд 360 мс.
  @Test fun slideMatchesMockup() {
    assertEquals(360L, SheetMotion.DURATION_MS)
    assertEquals(listOf(0.2f, 0.8f, 0.2f, 1f), listOf(SheetMotion.X1, SheetMotion.Y1, SheetMotion.X2, SheetMotion.Y2))
  }
}
