package app.streamsplease.bridge

import android.app.Activity
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.ViewGroup

private const val HIDDEN_OFFSET = 16384f
private const val REDRAW_DELAY_MS = 250L

internal class SurfaceOutput(activity: Activity, private val host: VideoOutputHost) : VideoOutput, SurfaceHolder.Callback {
    override val view = SurfaceView(activity)
    override var ready = false
        private set
    override var visible = false
        set(value) {
            field = value
            view.translationX = if (value) 0f else HIDDEN_OFFSET
        }
    private val redraw = Runnable { if (ready && !host.playing) host.redrawSurface() }

    init {
        view.holder.addCallback(this)
    }

    override fun surfaceCreated(holder: SurfaceHolder) = Unit

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        if (!ready) {
            ready = true
            return host.attachSurface(holder.surface, width, height)
        }
        host.resizeSurface(width, height)
        view.removeCallbacks(redraw)
        view.postDelayed(redraw, REDRAW_DELAY_MS)
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        view.removeCallbacks(redraw)
        if (ready) host.detachSurface()
        ready = false
    }

    override fun release() {
        view.removeCallbacks(redraw)
        view.holder.removeCallback(this)
        ready = false
        (view.parent as? ViewGroup)?.removeView(view)
    }
}
