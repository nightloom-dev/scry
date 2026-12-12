package dev.nightloom.scrynative

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File
import java.net.URI

// Свой провайдер: у expo-sharing чужой авторитет и корни external/files; здесь только cache-path (res/xml/scry_share_paths.xml).
class ScryShareFileProvider : FileProvider()

// Песочница шарит картинку fire-and-forget: expo-sharing ждёт onActivityResult MainActivity, которой при выборе SCRY
// (OverlayActivity в своём task) результата не получить, и следующий shareAsync падает «Another share request» (scry-9t0.39).
object ShareImage {
  /** file:// строго внутри [cacheDir] (canonicalPath: без `..` и симлинков наружу); иначе null. Сам cacheDir не файл. */
  fun resolve(cacheDir: File, fileUri: String): File? {
    val path = try {
      URI(fileUri).takeIf { it.scheme == "file" && it.rawAuthority.isNullOrEmpty() && it.rawQuery == null && it.rawFragment == null }?.path
    } catch (_: Exception) { null } ?: return null
    val f = File(path).canonicalFile
    return f.takeIf { it.path.startsWith(cacheDir.canonicalPath + File.separator) && it.isFile }
  }

  fun share(ctx: Context, fileUri: String) {
    val file = resolve(ctx.cacheDir, fileUri) ?: throw IllegalArgumentException("not a file inside app cache")
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.ScryShareFileProvider", file)
    val send = Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    // Чузер не из Activity: NEW_TASK обязателен. Чтение uri получателю даёт чузер по FLAG_GRANT_READ_URI_PERMISSION.
    ctx.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }
}
