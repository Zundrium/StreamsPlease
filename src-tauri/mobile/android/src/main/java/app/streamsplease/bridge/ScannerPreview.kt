package app.streamsplease.bridge

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.util.AttributeSet
import android.view.MotionEvent
import com.journeyapps.barcodescanner.BarcodeView
import com.journeyapps.barcodescanner.Size
import com.journeyapps.barcodescanner.ViewfinderView
import com.journeyapps.barcodescanner.camera.CameraInstance
import com.journeyapps.barcodescanner.camera.CenterCropStrategy
import kotlin.math.max
import kotlin.math.min

private const val SHORT_SIDE = 1080

class ScannerPreview(context: Context, attributes: AttributeSet?) : BarcodeView(context, attributes) {
    private var focus: ScannerFocus? = null

    init {
        isClickable = true
        previewScalingStrategy = DetailedPreview()
    }

    override fun createCameraInstance(): CameraInstance =
        ScannerFocus(context).also {
            it.cameraSettings = cameraSettings
            focus = it
        }

    override fun previewStarted() {
        super.previewStarted()
        focus?.start()
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.action == MotionEvent.ACTION_UP) focusAt(event.x, event.y)
        return super.onTouchEvent(event)
    }

    private fun focusAt(x: Float, y: Float) {
        val size = previewSize ?: return
        val camera = focus ?: return
        val scale = max(width / size.width.toFloat(), height / size.height.toFloat())
        val across = (x - width / 2f) / (size.width * scale)
        val down = (y - height / 2f) / (size.height * scale)
        camera.focus(focusArea(across, down, camera.cameraRotation))
    }
}

private class DetailedPreview : CenterCropStrategy() {
    override fun getBestPreviewSize(sizes: List<Size>, desired: Size): Size {
        val scale = max(1f, SHORT_SIDE.toFloat() / min(desired.width, desired.height).coerceAtLeast(1))
        val detailed = Size((desired.width * scale).toInt(), (desired.height * scale).toInt())
        return super.getBestPreviewSize(sizes, detailed)
    }
}

class ScannerFrame(context: Context, attributes: AttributeSet?) : ViewfinderView(context, attributes) {
    private val outline = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        style = Paint.Style.STROKE
        strokeWidth = 3 * resources.displayMetrics.density
    }

    init {
        setLaserVisibility(false)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        framingRect?.let { canvas.drawRect(it, outline) }
    }
}
