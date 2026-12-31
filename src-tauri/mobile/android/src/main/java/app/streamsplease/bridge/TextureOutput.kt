package app.streamsplease.bridge

import android.app.Activity
import android.graphics.SurfaceTexture
import android.view.Surface
import android.view.TextureView
import android.view.ViewGroup

internal class TextureOutput(activity: Activity, private val host: VideoOutputHost) : VideoOutput, TextureView.SurfaceTextureListener {
    override val view = TextureView(activity)
    private var surface: Surface? = null
    private var frameBeforeResize: Long? = null
    override val ready get() = surface != null
    override var visible: Boolean
        get() = view.alpha == 1f
        set(value) {
            view.alpha = if (value) 1f else 0f
        }

    init {
        view.isOpaque = true
        view.surfaceTextureListener = this
    }

    override fun onSurfaceTextureAvailable(target: SurfaceTexture, width: Int, height: Int) {
        val window = Surface(target)
        surface = window
        host.attachSurface(window, width, height)
    }

    override fun onSurfaceTextureSizeChanged(target: SurfaceTexture, width: Int, height: Int) {
        if (target !== view.surfaceTexture || surface == null) return
        frameBeforeResize = if (host.playing) null else target.timestamp
        host.resizeSurface(width, height)
    }

    override fun onSurfaceTextureUpdated(target: SurfaceTexture) {
        val previous = frameBeforeResize ?: return
        view.postOnAnimation {
            if (previous != frameBeforeResize || target !== view.surfaceTexture || target.timestamp == previous) return@postOnAnimation
            frameBeforeResize = null
            if (!host.playing) host.redrawSurface()
        }
    }

    override fun onSurfaceTextureDestroyed(target: SurfaceTexture): Boolean {
        frameBeforeResize = null
        if (surface != null) {
            host.detachSurface()
            surface?.release()
            surface = null
        }
        return true
    }

    override fun release() {
        view.surfaceTextureListener = null
        (view.parent as? ViewGroup)?.removeView(view)
        frameBeforeResize = null
        surface?.release()
        surface = null
    }
}
