package dev.nightloom.scrynative

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/** Действие «Exit 100%» уведомления notice: снимает его и открывает scry://exit/{id}/100 (действие уведомления само не снимается). */
class NoticeExitActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent.getStringExtra("incidentId")?.takeIf { it.isNotEmpty() && it.length <= NoticePayload.MAX_ID }?.let { id ->
      NoticeNotifier.cancel(this, id)
      startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(exitDeepLink(id, 100))).setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    finish()
  }
}
