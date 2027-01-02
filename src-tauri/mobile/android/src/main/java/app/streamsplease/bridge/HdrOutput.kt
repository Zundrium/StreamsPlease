package app.streamsplease.bridge

import android.app.Activity
import android.graphics.Color
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import kotlin.math.roundToInt

internal class HdrOutput(activity: Activity, host: VideoOutputHost) : VideoOutput {
    private val video = SurfaceOutput(activity, host)
    private val subtitles = TextView(activity).apply {
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        setShadowLayer(5f, 0f, 2f, Color.BLACK)
        maxLines = 6
    }
    override val view = FrameLayout(activity)
    override val ready get() = video.ready
    override var visible: Boolean
        get() = video.visible
        set(value) {
            video.visible = value
            view.setBackgroundColor(if (value) Color.BLACK else Color.TRANSPARENT)
            subtitles.alpha = if (value) 1f else 0f
        }
    var aspect = 16.0 / 9.0
        set(value) {
            if (!value.isFinite() || value !in 0.1..10.0 || value == field) return
            field = value
            fit()
        }

    init {
        view.addView(video.view, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
        view.addView(subtitles, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        view.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> fit() }
    }

    private fun fit() {
        val w = view.width
        val h = view.height
        if (w <= 0 || h <= 0) return
        val width = minOf(w, (h * aspect).roundToInt())
        val height = minOf(h, (w / aspect).roundToInt())
        val current = video.view.layoutParams
        if (current.width == width && current.height == height) return
        video.view.layoutParams = FrameLayout.LayoutParams(width, height, Gravity.CENTER)
        subtitles.setTextSize(TypedValue.COMPLEX_UNIT_PX, minOf(w, h) * 0.047f)
        subtitles.setPadding(w / 20, 0, w / 20, h / 16)
    }

    fun caption(value: String) {
        subtitles.text = value.take(4096)
    }

    override fun release() {
        video.release()
        (view.parent as? ViewGroup)?.removeView(view)
    }
}
