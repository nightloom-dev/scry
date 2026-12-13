package dev.nightloom.scrynative

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Кнопки «Open» и «Exit 100%» уведомления notice: снимают его (действие само не снимается) и открывают
 * [noticeLink]: без [EXTRA_PCT] `scry://incident/<id>`, с ним `exitDeepLink` (`scry://exit?incident=<id>&pct=<n>`).
 */
class NoticeActionActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent.getStringExtra(EXTRA_INCIDENT)?.takeIf { it.isNotEmpty() && it.length <= NoticePayload.MAX_ID }?.let { id ->
      NoticeNotifier.cancel(this, id)
      val pct = if (intent.hasExtra(EXTRA_PCT)) intent.getIntExtra(EXTRA_PCT, 0) else null
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(noticeLink(id, pct))).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    finish()
  }

  companion object {
    const val EXTRA_INCIDENT = "incidentId"
    const val EXTRA_PCT = "pct"
  }
}
