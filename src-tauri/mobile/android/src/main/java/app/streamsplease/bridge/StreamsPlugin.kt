package app.streamsplease.bridge

import android.app.Activity
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.client.android.Intents
import com.journeyapps.barcodescanner.ScanIntentResult
import com.journeyapps.barcodescanner.ScanOptions
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

@InvokeArg
class EventSubscription {
    lateinit var channel: Channel
}

@TauriPlugin
class StreamsPlugin(private val activity: Activity) : Plugin(activity) {
    private var video: VideoPlayer? = null
    private var channel: Channel? = null
    private var fullscreen = false
    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            channel?.send(JSObject().apply { put("event", "back") })
        }
    }

    override fun load(webView: WebView) {
        val host = activity as AppCompatActivity
        host.onBackPressedDispatcher.addCallback(host, back)
        webView.post {
            webView.setBackgroundColor(Color.TRANSPARENT)
            val root = host.findViewById<android.view.ViewGroup>(android.R.id.content)
            root.setBackgroundColor(Color.rgb(17, 17, 17))
            ViewCompat.setOnApplyWindowInsetsListener(root) { view, window ->
                val padded = if (fullscreen) WindowInsetsCompat.Type.ime() else WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
                val inset = window.getInsets(padded)
                view.setPadding(inset.left, inset.top, inset.right, inset.bottom)
                // Consuming the insets leaves stale padding inside newer WebViews.
                WindowInsetsCompat.Builder(window).setInsets(padded, Insets.NONE).build()
            }
            ViewCompat.requestApplyInsets(root)
            video = VideoPlayer(activity, webView) { channel?.send(it) }
        }
    }

    @Command
    fun events(invoke: Invoke) {
        channel = invoke.parseArgs(EventSubscription::class.java).channel
        back.isEnabled = true
        invoke.resolve()
    }

    @Command
    fun player(invoke: Invoke) {
        activity.runOnUiThread {
            try {
                val args = invoke.getArgs()
                when (args.getString("type")) {
                    "background" -> {
                        activity.moveTaskToBack(true)
                        invoke.resolve()
                    }
                    "fullscreen" -> {
                        val bars = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
                        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        fullscreen = args.getBoolean("value")
                        if (fullscreen) bars.hide(WindowInsetsCompat.Type.systemBars())
                        else bars.show(WindowInsetsCompat.Type.systemBars())
                        activity.requestedOrientation = if (fullscreen) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                            else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        ViewCompat.requestApplyInsets(activity.findViewById(android.R.id.content))
                        invoke.resolve()
                    }
                    else -> video?.run(invoke) ?: invoke.reject("The Android window is unavailable.")
                }
            } catch (e: LinkageError) {
                invoke.reject("The Android video engine could not be loaded on this device.")
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Android playback failed.")
            }
        }
    }

    override fun onPause() {
        video?.pause()
    }

    private val files = Executors.newSingleThreadExecutor()
    private val resolver = activity.contentResolver
    private val access = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    private fun fileTask(invoke: Invoke, task: () -> Unit) {
        files.execute {
            try {
                task()
            } catch (e: SecurityException) {
                invoke.reject("File permission was lost. Disconnect and open the file again.")
            } catch (e: IllegalArgumentException) {
                invoke.reject("Choose an accessible file of the correct type and size.")
            } catch (e: Exception) {
                invoke.reject("Cannot access the file. Check your connection, storage and write permission.")
            }
        }
    }

    private fun document(uri: Uri?): Uri {
        require(uri != null && uri.scheme == "content" && !uri.authority.isNullOrBlank())
        return uri
    }

    private fun profileUri(invoke: Invoke): Uri {
        val uri = document(Uri.parse(invoke.getArgs().getString("uri")))
        if (resolver.persistedUriPermissions.none { it.uri == uri && it.isReadPermission && it.isWritePermission }) {
            throw SecurityException()
        }
        return uri
    }

    private fun picker(invoke: Invoke, create: Boolean, name: String, mime: String, callback: String) {
        val intent = Intent(if (create) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
        intent.addCategory(Intent.CATEGORY_OPENABLE)
        intent.type = if (create) mime else "*/*"
        if (create) intent.putExtra(Intent.EXTRA_TITLE, name)
        if (callback == "profileSelected") {
            intent.addFlags(access or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        try {
            startActivityForResult(invoke, intent, callback)
        } catch (e: Exception) {
            invoke.reject("No compatible document picker is available.")
        }
    }

    private fun read(uri: Uri, limit: Int): String {
        val bytes = ByteArrayOutputStream()
        requireNotNull(resolver.openInputStream(uri)).use { stream ->
            val chunk = ByteArray(16384)
            while (true) {
                val count = stream.read(chunk)
                if (count < 0) break
                require(bytes.size() + count <= limit)
                bytes.write(chunk, 0, count)
            }
        }
        return bytes.toByteArray().decodeToString(throwOnInvalidSequence = true)
    }

    private fun write(uri: Uri, contents: String) {
        val bytes = contents.toByteArray(Charsets.UTF_8)
        require(bytes.isNotEmpty() && bytes.size <= 8_000_000)
        requireNotNull(resolver.openOutputStream(uri, "wt")).use { it.write(bytes) }
    }

    @Command
    fun selectProfile(invoke: Invoke) {
        picker(invoke, invoke.getArgs().getBoolean("create"), "StreamsPlease.profile.json",
            "application/json", "profileSelected")
    }

    @ActivityCallback
    fun profileSelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolve()
        fileTask(invoke) {
            val intent = requireNotNull(result.data)
            val uri = document(intent.data)
            if (intent.flags and access != access) throw SecurityException()
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0)?.take(256) else null
            }
            resolver.takePersistableUriPermission(uri, access)
            invoke.resolve(JSObject().apply {
                put("uri", uri.toString())
                put("name", name ?: "StreamsPlease.profile.json")
            })
        }
    }

    @Command
    fun readProfile(invoke: Invoke) = fileTask(invoke) {
        val contents = read(profileUri(invoke), 8_000_000)
        invoke.resolve(JSObject().apply { put("contents", contents) })
    }

    @Command
    fun writeProfile(invoke: Invoke) = fileTask(invoke) {
        write(profileUri(invoke), invoke.getArgs().getString("contents"))
        invoke.resolve()
    }

    @Command
    fun releaseProfile(invoke: Invoke) = fileTask(invoke) {
        resolver.releasePersistableUriPermission(profileUri(invoke), access)
        invoke.resolve()
    }

    @Command
    fun exportDocument(invoke: Invoke) {
        val xml = invoke.getArgs().getBoolean("ratings")
        picker(invoke, true,
            if (xml) "streamsplease-ratings.xml" else "streamsplease-library.json",
            if (xml) "application/xml" else "application/json", "exportSelected")
    }

    @ActivityCallback
    fun exportSelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolveObject(false)
        fileTask(invoke) {
            write(document(result.data?.data), invoke.getArgs().getString("contents"))
            invoke.resolveObject(true)
        }
    }

    @Command
    fun importLibrary(invoke: Invoke) = picker(invoke, false, "", "application/json", "librarySelected")

    @ActivityCallback
    fun librarySelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolve()
        fileTask(invoke) {
            val source = read(document(result.data?.data), 5_000_000)
            invoke.resolveObject(source)
        }
    }

    @Command
    fun deviceName(invoke: Invoke) = invoke.resolveObject(Build.MODEL)

    @Command
    fun scanCode(invoke: Invoke) {
        val options = ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt("Scan the QR code on your other device")
            .setBeepEnabled(false)
            .setOrientationLocked(false)
        try {
            startActivityForResult(invoke, options.createScanIntent(activity), "codeScanned")
        } catch (e: Exception) {
            invoke.reject("The camera is unavailable. Copy the code from your other device instead.")
        }
    }

    @ActivityCallback
    fun codeScanned(invoke: Invoke, result: ActivityResult) {
        if (result.data?.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false) == true) {
            return invoke.reject("Allow camera access to scan, or copy the code from your other device.")
        }
        val code = ScanIntentResult.parseActivityResult(result.resultCode, result.data).contents
        if (code == null) invoke.resolve() else invoke.resolveObject(code)
    }

    override fun onDestroy(activity: AppCompatActivity) {
        back.remove()
        channel = null
        video?.dispose()
        video = null
        files.shutdown()
    }
}
