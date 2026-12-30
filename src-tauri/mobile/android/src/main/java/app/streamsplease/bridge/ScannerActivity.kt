package app.streamsplease.bridge

import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.DecoratedBarcodeView
import com.journeyapps.barcodescanner.camera.CameraSettings

class ScannerActivity : CaptureActivity(), DecoratedBarcodeView.TorchListener {
    private lateinit var scanner: DecoratedBarcodeView
    private lateinit var light: Button
    private var lit = false

    override fun initializeContent(): DecoratedBarcodeView {
        setContentView(R.layout.scanner)
        scanner = findViewById(R.id.scanner)
        light = findViewById(R.id.scanner_light)
        arrange(findViewById(R.id.scanner_root))
        findViewById<View>(R.id.scanner_cancel).setOnClickListener { finish() }
        connectLight()
        return scanner
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        scanner.cameraSettings = CameraSettings().apply {
            isAutoFocusEnabled = false
            focusMode = CameraSettings.FocusMode.CONTINUOUS
            isBarcodeSceneModeEnabled = true
            isMeteringEnabled = true
        }
    }

    private fun arrange(root: LinearLayout) {
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            val bars = insets.getInsets(types)
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        if (resources.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE) return
        root.orientation = LinearLayout.HORIZONTAL
        val height = LinearLayout.LayoutParams.MATCH_PARENT
        scanner.layoutParams = LinearLayout.LayoutParams(0, height, 3f)
        findViewById<View>(R.id.scanner_controls).layoutParams = LinearLayout.LayoutParams(0, height, 2f)
    }

    private fun connectLight() {
        if (!packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_FLASH)) {
            light.visibility = View.GONE
            return
        }
        scanner.setTorchListener(this)
        light.setOnClickListener { if (lit) scanner.setTorchOff() else scanner.setTorchOn() }
    }

    override fun onTorchOn() = showLight(true)

    override fun onTorchOff() = showLight(false)

    private fun showLight(on: Boolean) {
        lit = on
        light.setText(if (on) R.string.scanner_light_off else R.string.scanner_light_on)
    }

    override fun onPause() {
        if (lit) scanner.setTorchOff()
        super.onPause()
    }
}
