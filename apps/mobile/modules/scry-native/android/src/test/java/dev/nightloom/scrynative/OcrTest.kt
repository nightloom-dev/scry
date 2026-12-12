package dev.nightloom.scrynative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OcrTest {
  private val cache = java.io.File(System.getProperty("java.io.tmpdir"), "ocr-cache-test").apply { mkdirs() }
  @Test fun ownCopy() = assertTrue(Ocr.isOwnCopy(cache, java.io.File(cache, "scry-share-x.jpg")))
  @Test fun traversal() = assertFalse(Ocr.isOwnCopy(cache, java.io.File(cache, "../files/scry-share-x.jpg")))
  @Test fun otherDir() = assertFalse(Ocr.isOwnCopy(cache, java.io.File("/data/data/app/files/scry-share-x.jpg")))
  @Test fun otherName() = assertFalse(Ocr.isOwnCopy(cache, java.io.File(cache, "secret.db")))
  @Test fun symlinkOutOfCache() {
    val outside = java.io.File(cache.parentFile, "ocr-outside").apply { mkdirs() }
    val target = java.io.File(outside, "x.jpg").apply { writeText("x") }
    val link = java.io.File(cache, "scry-share-link.jpg").also { it.delete() }
    java.nio.file.Files.createSymbolicLink(link.toPath(), target.toPath())
    assertFalse(Ocr.isOwnCopy(cache, link))
    link.delete()
  }
  @Test fun nested() = assertFalse(Ocr.isOwnCopy(cache, java.io.File(cache, "sub/scry-share-x.jpg")))
  @Test fun smallImageUntouched() = assertEquals(1080 to 1200, Ocr.targetSize(1080, 1200))
  @Test fun portraitScaledByHeight() = assertEquals(720 to 1600, Ocr.targetSize(1080, 2400))
  @Test fun landscapeScaledByWidth() = assertEquals(1600 to 720, Ocr.targetSize(3200, 1440))
  @Test fun neverZero() = assertEquals(1 to 1600, Ocr.targetSize(1, 100000))
  @Test fun sampleSizeKeepsAtLeastTarget() {
    assertEquals(1, Ocr.sampleSize(1080, 2400))
    assertEquals(2, Ocr.sampleSize(3200, 2000))
    assertEquals(4, Ocr.sampleSize(6400, 4000))
  }
}
