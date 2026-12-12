package dev.nightloom.scrynative

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * Слой чипов ассистента (макет AssistChips): карточка снизу «SCRY assistant · N on this screen» и ряд чипов-сущностей.
 * Первый чип — залитый, остальные — контурные; значок вердикта (форма + цвет) появляется, когда пришёл ответ resolve/quick.
 * Тап по пустому месту — [onDismiss].
 */
class ChipLayer(ctx: Context, onDismiss: () -> Unit) : FrameLayout(ctx) {
  private val dp = ctx.resources.displayMetrics.density
  private val chips = ArrayList<TextView>()
  private val row = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
  private val count = TextView(ctx)
  private val card = LinearLayout(ctx)

  private fun px(v: Int) = (v * dp).toInt()
  private fun color(id: Int) = ContextCompat.getColor(context, id)

  private fun label(t: TextView, ink: Int) = t.apply {
    typeface = ScryUi.mono(context)
    textSize = 11f
    letterSpacing = 0.08f
    includeFontPadding = false
    setTextColor(color(ink))
  }

  init {
    setOnClickListener { onDismiss() }
    card.apply {
      orientation = LinearLayout.VERTICAL
      setBackgroundResource(R.drawable.scry_sheet_bg)
      setPadding(0, px(16), 0, px(28))
      isClickable = true // тап по карточке не закрывает слой
      visibility = View.GONE
    }
    val head = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(px(24), 0, px(24), 0)
    }
    head.addView(ImageView(context).apply {
      setImageResource(R.drawable.scry_ic_notification)
      setColorFilter(color(R.color.scry_ink))
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }, LinearLayout.LayoutParams(px(16), px(16)).apply { marginEnd = px(8) })
    head.addView(label(TextView(context), R.color.scry_ink).apply {
      text = context.getString(R.string.scry_assist_title).uppercase()
    }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
    head.addView(label(count, R.color.scry_ink_faint))
    card.addView(head)
    card.addView(TextView(context).apply {
      text = context.getString(R.string.scry_assist_hint)
      typeface = ScryUi.regular(context)
      textSize = 14f
      setTextColor(color(R.color.scry_ink_muted))
      setPadding(px(24), px(8), px(24), 0)
    })
    card.addView(HorizontalScrollView(context).apply {
      isHorizontalScrollBarEnabled = false
      overScrollMode = View.OVER_SCROLL_NEVER
      setPadding(px(24), 0, px(24), 0)
      clipToPadding = false
      addView(row)
    }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = px(12) })
    addView(card, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.BOTTOM))
  }

  fun setChips(items: List<AssistScreen.Located>, onTap: (Int) -> Unit) {
    row.removeAllViews()
    chips.clear()
    card.visibility = if (items.isEmpty()) View.GONE else View.VISIBLE
    count.text = context.getString(R.string.scry_assist_count, items.size).uppercase()
    items.forEachIndexed { i, it ->
      val primary = i == 0
      val v = TextView(context).apply {
        text = AssistChips.label(it.ref)
        typeface = ScryUi.mono(context)
        textSize = 14f
        fontFeatureSettings = "tnum"
        gravity = Gravity.CENTER_VERTICAL
        compoundDrawablePadding = px(8)
        setTextColor(color(if (primary) R.color.scry_ink_inverse else R.color.scry_ink))
        setPadding(px(16), 0, px(16), 0)
        background = GradientDrawable().apply {
          cornerRadius = px(22).toFloat()
          setColor(if (primary) color(R.color.scry_ink) else 0) // transparent
          setStroke(px(1).coerceAtLeast(1), color(if (primary) R.color.scry_ink else R.color.scry_line_strong))
        }
        setOnClickListener { onTap(i) }
      }
      chips.add(v)
      row.addView(v, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, px(44)).apply { if (i > 0) marginStart = px(8) })
      setLevel(i, null)
    }
  }

  fun setLevel(i: Int, level: String?) {
    val v = chips.getOrNull(i) ?: return
    val tone = levelTone(level)
    v.contentDescription = context.getString(
      when (tone) {
        LevelTone.CLEAN -> R.string.scry_chip_clean
        LevelTone.CAUTION -> R.string.scry_chip_caution
        LevelTone.DANGER -> R.string.scry_chip_danger
        LevelTone.NONE -> R.string.scry_chip_unknown
      },
    ) + ", " + v.text
    // На залитом первом чипе «нет вердикта» рисуем inverse: ink_muted на ink почти не виден.
    val c = if (i == 0 && tone == LevelTone.NONE) color(R.color.scry_ink_inverse) else color(tone.colorRes())
    val badge = ToneBadge(tone, c).apply { setBounds(0, 0, px(10), px(10)) }
    v.setCompoundDrawables(badge, null, null, null)
  }
}
