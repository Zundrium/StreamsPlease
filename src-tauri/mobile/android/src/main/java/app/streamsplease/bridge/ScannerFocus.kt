@file:Suppress("DEPRECATION")

package app.streamsplease.bridge

import android.content.Context
import android.graphics.Rect
import android.hardware.Camera
import android.os.Handler
import android.os.Looper
import com.journeyapps.barcodescanner.camera.CameraInstance

private const val REFOCUS_MS = 5_000L
private const val SWEEP_MS = 3_000L
private const val LIMIT = 1_000
private const val AREA = 200
private val center = Rect(-400, -400, 400, 400)
private val continuous = setOf(
    Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE,
    Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO
)

internal fun focusArea(across: Float, down: Float, rotation: Int): Rect {
    val (x, y) = when (rotation) {
        90 -> down to -across
        180 -> -across to -down
        270 -> -down to across
        else -> across to down
    }
    val left = (x * 2 * LIMIT).toInt().coerceIn(AREA - LIMIT, LIMIT - AREA)
    val top = (y * 2 * LIMIT).toInt().coerceIn(AREA - LIMIT, LIMIT - AREA)
    return Rect(left - AREA, top - AREA, left + AREA, top + AREA)
}

// Sweeps in auto mode and then returns to continuous focus, so both never run at once.
class ScannerFocus(context: Context) : CameraInstance(context) {
    private val main = Handler(Looper.getMainLooper())
    private val repeat = Runnable { focus(center) }
    private var resting: String? = null
    private var sweeps = 0

    fun start() {
        changeCameraParameters { if (it.focusMode in continuous) it else sweep(it, center) }
        repeatLater()
    }

    fun focus(area: Rect) {
        if (!isOpen) return
        changeCameraParameters { sweep(it, area) }
        repeatLater()
    }

    private fun repeatLater() {
        main.removeCallbacks(repeat)
        main.postDelayed(repeat, REFOCUS_MS)
    }

    override fun close() {
        main.removeCallbacks(repeat)
        super.close()
    }

    private fun sweep(parameters: Camera.Parameters, area: Rect): Camera.Parameters {
        val looper = Looper.myLooper()
        if (looper == null || Camera.Parameters.FOCUS_MODE_AUTO !in parameters.supportedFocusModes.orEmpty()) {
            return parameters
        }
        if (parameters.focusMode in continuous) resting = parameters.focusMode
        parameters.focusMode = Camera.Parameters.FOCUS_MODE_AUTO
        aim(parameters, area)
        val turn = ++sweeps
        Handler(looper).apply {
            post { begin(turn) }
            postDelayed({ rest(turn) }, SWEEP_MS)
        }
        return parameters
    }

    private fun aim(parameters: Camera.Parameters, area: Rect) {
        val areas = listOf(Camera.Area(area, LIMIT))
        if (parameters.maxNumFocusAreas > 0) parameters.focusAreas = areas
        if (parameters.maxNumMeteringAreas > 0) parameters.meteringAreas = areas
    }

    private fun begin(turn: Int) {
        try {
            cameraManager.camera?.autoFocus { _, _ -> rest(turn) }
        } catch (_: RuntimeException) {
            rest(turn)
        }
    }

    private fun rest(turn: Int) {
        val camera = cameraManager.camera
        val mode = resting
        if (turn != sweeps || camera == null || mode == null) return
        sweeps++
        runCatching {
            camera.cancelAutoFocus()
            camera.parameters = camera.parameters.apply { focusMode = mode }
        }
    }
}
