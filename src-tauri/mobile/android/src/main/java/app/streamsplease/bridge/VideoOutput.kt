package app.streamsplease.bridge

import android.app.Activity
import android.view.Surface
import android.view.View

internal interface VideoOutput {
    val view: View
    val ready: Boolean
    var visible: Boolean
    fun release()
}

internal interface VideoOutputHost {
    val playing: Boolean
    fun attachSurface(surface: Surface, width: Int, height: Int)
    fun resizeSurface(width: Int, height: Int)
    fun redrawSurface()
    fun detachSurface()
}

internal fun createVideoOutput(activity: Activity, television: Boolean, host: VideoOutputHost): VideoOutput =
    if (television) SurfaceOutput(activity, host) else TextureOutput(activity, host)
