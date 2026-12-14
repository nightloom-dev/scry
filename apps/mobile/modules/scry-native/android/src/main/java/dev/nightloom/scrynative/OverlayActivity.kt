package dev.nightloom.scrynative

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.animation.PathInterpolator
import androidx.activity.OnBackPressedCallback
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

// Sheet "Back": an event to JS while there is a subscriber, otherwise finish() (ADR-0009).
object OverlayBack {
  @Volatile var emit: (() -> Unit)? = null
}

// Sheet entry animation: s-sheet 360 ms, cubic-bezier(0.2, 0.8, 0.2, 1), from the bottom.
object SheetMotion {
  const val DURATION_MS = 360L
  const val X1 = 0.2f
  const val Y1 = 0.8f
  const val X2 = 0.2f
  const val Y2 = 1f
}

// Second entry into the same ReactHost as MainActivity. JS registers the ScryOverlay component.
class OverlayActivity : ReactActivity() {
  override fun getMainComponentName() = "ScryOverlay"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, true)

  override fun onCreate(savedInstanceState: Bundle?) {
    LaunchStore.set(this, intent)
    super.onCreate(null)
    showSkeleton()
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() = back()
    })
    setResult(RESULT_CANCELED) // leave the text in the source field unchanged
  }

  // singleTask: a repeated selection while the sheet is alive arrives here (JS gets onLaunch).
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    LaunchStore.set(this, intent)
  }

  // Native skeleton over the RN root: a translucent Activity has no starting window, and the first frame waits for RN.
  // Removed once Fabric mounts the first child in the RN root (the first RN frame), or after 10 s.
  private fun showSkeleton() {
    val content = findViewById<ViewGroup>(android.R.id.content)
    val rn = content.getChildAt(0)
    val sk = layoutInflater.inflate(R.layout.scry_overlay_skeleton, content, false)
    content.addView(sk)
    val drop = object : Runnable {
      override fun run() { sk.removeCallbacks(this); content.removeView(sk); rn?.alpha = 1f }
    }
    sk.postDelayed(drop, 10_000)
    // The skeleton does the sheet entry: the JS sheet stays put from the first frame.
    // With reduced motion / animations off it goes straight to the final state. The skeleton stays until the entry finishes.
    var sliding = false
    var rnReady = false
    fun tryDrop() { if (rnReady && !sliding) sk.post(drop) }
    if (ScryUi.motionOk(this)) {
      val sheet = sk.findViewById<View>(R.id.scry_skeleton_sheet)
      sheet.translationY = sheet.layoutParams.height.toFloat() // 100% of the sheet (height from scry_overlay_skeleton.xml)
      rn?.alpha = 0f // warm start: before the entry ends, the RN frame does not show the JS sheet under the skeleton
      sliding = true
      sheet.animate().translationY(0f)
        .setDuration(SheetMotion.DURATION_MS)
        .setInterpolator(PathInterpolator(SheetMotion.X1, SheetMotion.Y1, SheetMotion.X2, SheetMotion.Y2))
        .withEndAction { sliding = false; tryDrop() }
        .start()
    }
    sk.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        if (rn is ViewGroup && rn.childCount > 0) {
          sk.viewTreeObserver.removeOnPreDrawListener(this)
          rnReady = true // after the RN frame is drawn the skeleton is removed on the next frame (and after the entry)
          tryDrop()
        }
        return true
      }
    })
  }

  // The payload lives as long as the sheet (shared process: the next entry must not see the old text).
  // Only our own is cleared: on a quick repeated Scan, the old sheet's onDestroy does not wipe the fresh payload.
  private fun back() { OverlayBack.emit?.invoke() ?: finish() }

  // Without predictive back the key goes to onBackPressed, and ReactActivity forwards it to the shared JS runtime (the MainActivity stack).
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() = back()

  override fun onDestroy() {
    if (isFinishing) LaunchStore.release(this)
    super.onDestroy()
  }
}
