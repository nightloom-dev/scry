package dev.nightloom.scrynative

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareImageTest {
  private val root = Files.createTempDirectory("share").toFile().canonicalFile
  private val cache = File(root, "cache").apply { mkdirs() }
  private val png = File(cache, "a.png").apply { writeText("x") }
  private val secret = File(root, "secret.png").apply { writeText("x") }

  private fun uri(f: File) = "file://" + f.path

  @Test fun fileInsideCacheIsAccepted() = assertEquals(png, ShareImage.resolve(cache, uri(png)))

  @Test fun nestedFileIsAccepted() {
    val n = File(cache, "d/b.png").apply { parentFile.mkdirs(); writeText("x") }
    assertEquals(n, ShareImage.resolve(cache, uri(n)))
  }

  @Test fun dotDotEscapeIsRejected() = assertNull(ShareImage.resolve(cache, "file://" + cache.path + "/../secret.png"))

  @Test fun siblingWithSamePrefixIsRejected() {
    val evil = File(root, "cache-evil").apply { mkdirs() }
    assertNull(ShareImage.resolve(cache, uri(File(evil, "a.png").apply { writeText("x") })))
  }

  @Test fun symlinkOutsideIsRejected() {
    val link = File(cache, "link.png")
    Files.createSymbolicLink(link.toPath(), secret.toPath())
    assertNull(ShareImage.resolve(cache, uri(link)))
  }

  @Test fun otherSchemesAndDirsAndMissingAreRejected() {
    assertNull(ShareImage.resolve(cache, "content://x/a.png"))
    assertNull(ShareImage.resolve(cache, png.path))
    assertNull(ShareImage.resolve(cache, uri(cache)))
    assertNull(ShareImage.resolve(cache, uri(File(cache, "nope.png"))))
    assertNull(ShareImage.resolve(cache, "not a uri"))
  }
}
