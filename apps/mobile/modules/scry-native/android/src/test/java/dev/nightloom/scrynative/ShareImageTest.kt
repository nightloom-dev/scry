package dev.nightloom.scrynative

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareImageTest {
  private val root = Files.createTempDirectory("share").toFile().canonicalFile
  private val cache = File(root, "cache").apply { mkdirs() }
  private val ext = File(root, "ext-cache").apply { mkdirs() }
  private val roots = listOf<File?>(cache, ext)
  private val png = File(cache, "a.png").apply { writeText("x") }
  private val secret = File(root, "secret.png").apply { writeText("x") }

  private fun uri(f: File) = "file://" + f.path
  private fun resolve(u: String) = ShareImage.resolve(roots, u)

  @Test fun fileInsideCacheIsAccepted() = assertEquals(png, resolve(uri(png)))

  @Test fun fileInsideExternalCacheIsAccepted() {
    val e = File(ext, "b.png").apply { writeText("x") }
    assertEquals(e, resolve(uri(e)))
  }

  @Test fun missingExternalCacheRootIsSkipped() {
    assertEquals(png, ShareImage.resolve(listOf(null, cache), uri(png)))
  }

  @Test fun percentEncodedNameIsAccepted() {
    val sp = File(cache, "a b.png").apply { writeText("x") }
    assertEquals(sp, resolve("file://" + cache.path + "/a%20b.png"))
  }

  @Test fun nestedFileIsAccepted() {
    val n = File(cache, "d/b.png").apply { parentFile.mkdirs(); writeText("x") }
    assertEquals(n, resolve(uri(n)))
  }

  @Test fun dotDotEscapeIsRejected() {
    assertNull(resolve("file://" + cache.path + "/../secret.png"))
    assertNull(resolve("file://" + cache.path + "/%2e%2e/secret.png"))
  }

  @Test fun authorityQueryAndFragmentAreRejected() {
    assertNull(resolve("file://evil" + png.path))
    assertNull(resolve(uri(png) + "?q"))
    assertNull(resolve(uri(png) + "#f"))
  }

  @Test fun nonPngIsRejected() {
    val jpg = File(cache, "a.jpg").apply { writeText("x") }
    assertNull(resolve(uri(jpg)))
  }

  @Test fun directoryNamedPngIsRejected() {
    assertNull(resolve(uri(File(cache, "d.png").apply { mkdirs() })))
  }

  @Test fun siblingWithSamePrefixIsRejected() {
    val evil = File(root, "cache-evil").apply { mkdirs() }
    assertNull(resolve(uri(File(evil, "a.png").apply { writeText("x") })))
  }

  @Test fun symlinkOutsideIsRejected() {
    val link = File(cache, "link.png")
    Files.createSymbolicLink(link.toPath(), secret.toPath())
    assertNull(resolve(uri(link)))
  }

  @Test fun otherSchemesAndDirsAndMissingAreRejected() {
    assertNull(resolve("content://x/a.png"))
    assertNull(resolve(png.path))
    assertNull(resolve(uri(File(cache, "nope.png"))))
    assertNull(resolve("not a uri"))
  }
}
