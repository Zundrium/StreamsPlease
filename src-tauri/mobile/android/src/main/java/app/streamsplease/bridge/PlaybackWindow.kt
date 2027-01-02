package app.streamsplease.bridge

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

internal class PlaybackWindow(private val activity: Activity) {
    private var fullscreen = false

    fun attach(webView: WebView) {
        webView.setBackgroundColor(Color.TRANSPARENT)
        val root = activity.findViewById<ViewGroup>(android.R.id.content)
        showBackdrop(false)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, window ->
            val padded = paddedInsets()
            val inset = window.getInsets(padded)
            view.setPadding(inset.left, inset.top, inset.right, inset.bottom)
            // Consuming the insets leaves stale padding inside newer WebViews.
            WindowInsetsCompat.Builder(window).setInsets(padded, Insets.NONE).build()
        }
        ViewCompat.requestApplyInsets(root)
    }

    fun showBackdrop(player: Boolean) {
        val color = if (player) Color.BLACK else Color.rgb(17, 17, 17)
        activity.findViewById<ViewGroup>(android.R.id.content).setBackgroundColor(color)
    }

    private fun paddedInsets(): Int {
        val ime = WindowInsetsCompat.Type.ime()
        if (fullscreen) return ime
        return WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or ime
    }

    fun keepAwake(awake: Boolean) {
        val flag = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (awake) activity.window.addFlags(flag) else activity.window.clearFlags(flag)
    }

    fun showFullscreen(value: Boolean) {
        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        fullscreen = value
        if (fullscreen) bars.hide(WindowInsetsCompat.Type.systemBars())
        else bars.show(WindowInsetsCompat.Type.systemBars())
        activity.requestedOrientation = if (fullscreen) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        ViewCompat.requestApplyInsets(activity.findViewById(android.R.id.content))
    }
}
