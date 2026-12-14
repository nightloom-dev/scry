package dev.nightloom.scrynative

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File
import java.net.URI

// Own provider (ADR-0020): only cache-path and external-cache-path (res/xml/scry_share_paths.xml).
class ScryShareFileProvider : FileProvider()

// Share a PNG without waiting for a result: expo-sharing holds pendingPromise until its Activity's onActivityResult (ADR-0020).
object ShareImage {
  /**
      * file:// with no authority/query/fragment, .png extension, file inside one of [roots] (cacheDir, externalCacheDir)
      * by canonicalFile with a separator in the prefix (no `..` or symlinks escaping). Any parse or canonicalisation error gives null.
   */
  fun resolve(roots: List<File?>, fileUri: String): File? = runCatching {
    val u = URI(fileUri)
    if (u.scheme != "file" || !u.rawAuthority.isNullOrEmpty() || u.rawQuery != null || u.rawFragment != null) return null
    val f = File(u.path ?: return null).canonicalFile
    if (!f.name.endsWith(".png") || !f.isFile) return null
    f.takeIf { roots.any { r -> r != null && f.path.startsWith(r.canonicalPath + File.separator) } }
  }.getOrNull()

  fun share(ctx: Context, activity: android.app.Activity?, fileUri: String, title: String?, text: String?) {
    val file = resolve(listOf(ctx.cacheDir, ctx.externalCacheDir), fileUri) ?: throw IllegalArgumentException("not a png inside app cache")
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.ScryShareFileProvider", file)
    val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    // ClipData with the same uri: the system grants the chooser and the recipient read access through it and shows the preview.
    send.clipData = ClipData.newRawUri(null, uri)
    if (!text.isNullOrEmpty()) send.putExtra(Intent.EXTRA_TEXT, text)
    val chooser = Intent.createChooser(send, title)
    if (activity != null) activity.startActivity(chooser)
    else ctx.startActivity(chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
}
