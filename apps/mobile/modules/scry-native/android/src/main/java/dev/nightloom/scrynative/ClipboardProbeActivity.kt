package dev.nightloom.scrynative

import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.widget.Toast

/**
  * Tile and bubble tap. Transparent; the clipboard is read only in onWindowFocusChanged(true) (Android 10+
  * returns nothing otherwise), never stored or logged: no Log, no exceptions carrying text.
 */
class ClipboardProbeActivity : Activity() {
  private var done = false

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (!hasFocus || done) return
    done = true
    val clip = runCatching {
      getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()
    }.getOrNull()
    val mint = intent.getStringExtra(EXTRA_MINT)?.takeIf { LaunchParser.BASE58_ADDR.matches(it) }
    val origin = intent.getStringExtra("scry_origin")
    when (val a = ClipboardLogic.decide(clip, mint)) {
      is ClipboardLogic.Action.OpenText -> startActivity(
        Intent(Intent.ACTION_PROCESS_TEXT, null, this, OverlayActivity::class.java)
          .putExtra(Intent.EXTRA_PROCESS_TEXT, a.text)
          .putExtra("scry_origin", origin)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      )
      is ClipboardLogic.Action.OpenToken -> startActivity(BubbleService.xrayIntent(this, a.mint))
      ClipboardLogic.Action.Empty -> Toast.makeText(this, R.string.scry_clip_empty, Toast.LENGTH_SHORT).show()
      ClipboardLogic.Action.NoEntities -> Toast.makeText(this, R.string.scry_clip_none, Toast.LENGTH_SHORT).show()
    }
    finish()
  }

  companion object {
    const val EXTRA_MINT = "scry_mint"

    /** [origin] is `tile` or `clipboard` (bubble); [mint] is a fallback token when the clipboard has no entities. */
    fun intent(c: Context, origin: String, mint: String? = null): Intent =
      Intent(c, ClipboardProbeActivity::class.java)
        .putExtra("scry_origin", origin)
        .putExtra(EXTRA_MINT, mint)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
  }
}
