package app.streamsplease.bridge

import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.view.KeyEvent
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResult
import androidx.appcompat.app.AppCompatActivity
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
import java.nio.charset.CharacterCodingException
import java.util.concurrent.Executors

@InvokeArg
class EventSubscription {
    lateinit var channel: Channel
}

private fun isTelevision(activity: Activity): Boolean {
    val modes = activity.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager
    return modes.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
        activity.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
}

@TauriPlugin
class StreamsPlugin(private val activity: Activity) : Plugin(activity) {
    private var video: VideoPlayer? = null
    private var channel: Channel? = null
    private val window = PlaybackWindow(activity)
    private val television = isTelevision(activity)
    private val nearby = NearbyServices(activity, television)
    private val installer = UpdateInstaller(activity, television)
    private val documents = DocumentStore(activity.contentResolver)
    private val files = Executors.newSingleThreadExecutor()

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            channel?.send(JSObject().apply { put("event", "back") })
        }
    }

    override fun load(webView: WebView) {
        val host = activity as AppCompatActivity
        host.onBackPressedDispatcher.addCallback(host, back)
        webView.post {
            window.attach(webView)
            if (television) attachRemote(webView)
            video = VideoPlayer(activity, webView, television) { channel?.send(it) }
        }
    }

    private fun attachRemote(webView: WebView) {
        webView.requestFocus()
        webView.setOnKeyListener { _, code, event ->
            val key = when (code) {
                KeyEvent.KEYCODE_DPAD_CENTER -> return@setOnKeyListener pressEnter(webView, event)
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
                KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay"
                KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause"
                else -> return@setOnKeyListener false
            }
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) sendKey(key)
            true
        }
    }

    // The page receives OK as Enter, which activates native controls on every WebView version.
    private fun pressEnter(webView: WebView, event: KeyEvent): Boolean {
        if (event.repeatCount > 0) return true
        return webView.dispatchKeyEvent(
            KeyEvent(event.downTime, event.eventTime, event.action, KeyEvent.KEYCODE_ENTER, 0)
        )
    }

    private fun sendKey(key: String) {
        channel?.send(JSObject().apply {
            put("event", "tvKey")
            put("key", key)
        })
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
                dispatchPlayer(invoke)
            } catch (e: LinkageError) {
                invoke.reject("The Android video engine could not be loaded on this device.")
            } catch (e: Exception) {
                invoke.reject(e.message ?: "Android playback failed.")
            }
        }
    }

    private fun dispatchPlayer(invoke: Invoke) {
        val args = invoke.getArgs()
        when (args.getString("type")) {
            "background" -> activity.moveTaskToBack(true)
            "awake" -> window.keepAwake(args.getBoolean("value"))
            "backdrop" -> window.showBackdrop(args.getBoolean("value"))
            "fullscreen" -> window.showFullscreen(args.getBoolean("value"))
            else -> {
                val player = video ?: return invoke.reject("The Android window is unavailable.")
                return player.run(invoke)
            }
        }
        invoke.resolve()
    }

    override fun onPause(activity: AppCompatActivity) {
        video?.pause()
    }

    override fun onResume(activity: AppCompatActivity) {
        installer.resume()
    }

    private fun fileTask(invoke: Invoke, task: () -> Unit) {
        files.execute {
            try {
                task()
            } catch (e: SecurityException) {
                invoke.reject("File permission was lost. Disconnect and open the file again.")
            } catch (e: IllegalArgumentException) {
                invoke.reject("Choose an accessible file of the correct type and size.")
            } catch (e: CharacterCodingException) {
                invoke.reject("The selected file is not valid UTF-8 text.")
            } catch (e: Exception) {
                invoke.reject("Cannot access the file. Check your connection, storage and write permission.")
            }
        }
    }

    private fun picker(invoke: Invoke, create: Boolean, name: String, mime: String, callback: String) {
        val intent = Intent(if (create) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
        intent.addCategory(Intent.CATEGORY_OPENABLE)
        intent.type = if (create) mime else "*/*"
        if (create) intent.putExtra(Intent.EXTRA_TITLE, name)
        if (callback == "profileSelected") {
            intent.addFlags(documents.access or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        try {
            startActivityForResult(invoke, intent, callback)
        } catch (e: Exception) {
            invoke.reject("No compatible document picker is available.")
        }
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
            invoke.resolve(documents.selectProfile(requireNotNull(result.data)))
        }
    }

    @Command
    fun readProfile(invoke: Invoke) = fileTask(invoke) {
        val contents = documents.readProfile(invoke.getArgs().getString("uri"))
        invoke.resolve(JSObject().apply { put("contents", contents) })
    }

    @Command
    fun writeProfile(invoke: Invoke) = fileTask(invoke) {
        val args = invoke.getArgs()
        documents.writeProfile(args.getString("uri"), args.getString("contents"))
        invoke.resolve()
    }

    @Command
    fun releaseProfile(invoke: Invoke) = fileTask(invoke) {
        documents.releaseProfile(invoke.getArgs().getString("uri"))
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
            documents.export(result.data?.data, invoke.getArgs().getString("contents"))
            invoke.resolveObject(true)
        }
    }

    @Command
    fun importLibrary(invoke: Invoke) = picker(invoke, false, "", "application/json", "librarySelected")

    @ActivityCallback
    fun librarySelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolve()
        fileTask(invoke) {
            val source = documents.readLibrary(result.data?.data)
            invoke.resolveObject(source)
        }
    }

    private fun hasPicker(): Boolean {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        val pickers = activity.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
        return pickers.any { !it.activityInfo.packageName.contains("frameworkpackagestubs") }
    }

    @Command
    fun canChooseFile(invoke: Invoke) = invoke.resolveObject(hasPicker())

    @Command
    fun chooseProviders(invoke: Invoke) {
        if (hasPicker()) return picker(invoke, false, "", "application/json", "providersSelected")
        invoke.reject("This device cannot open files. Copy the configuration from a linked device instead.")
    }

    @ActivityCallback
    fun providersSelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolve()
        fileTask(invoke) { invoke.resolve(documents.readNamed(result.data?.data, 256 * 1024)) }
    }

    @Command
    fun chooseVpn(invoke: Invoke) {
        if (hasPicker()) return picker(invoke, false, "", "*/*", "vpnSelected")
        invoke.reject("This device cannot open files. Copy the VPN from a linked device instead.")
    }

    @ActivityCallback
    fun vpnSelected(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK) return invoke.resolve()
        fileTask(invoke) { invoke.resolve(documents.readNamed(result.data?.data, 16 * 1024)) }
    }

    @Command
    fun installUpdate(invoke: Invoke) = files.execute { installer.install(invoke) }

    @Command
    fun television(invoke: Invoke) = invoke.resolveObject(television)

    @Command
    fun hdrFormats(invoke: Invoke) = activity.runOnUiThread {
        val types = runCatching { displayHdrTypes(activity.window.decorView.display) }
            .getOrElse { return@runOnUiThread invoke.reject("Android could not check this display.") }
        files.execute {
            runCatching { playableHdrFormats(types) }
                .onSuccess { invoke.resolveObject(it) }
                .onFailure { invoke.reject("Android could not check its video decoders.") }
        }
    }

    @Command
    fun deviceName(invoke: Invoke) = invoke.resolveObject(Build.MODEL)

    @Command
    fun startNearby(invoke: Invoke) = activity.runOnUiThread { nearby.start(invoke) }

    @Command
    fun nearbyChanges(invoke: Invoke) = activity.runOnUiThread { nearby.changes(invoke) }

    @Command
    fun stopNearby(invoke: Invoke) = activity.runOnUiThread {
        nearby.stop(invoke.getArgs().getString("key"))
        invoke.resolve()
    }

    @Command
    fun scanCode(invoke: Invoke) {
        val options = ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setCaptureActivity(ScannerActivity::class.java)
            .addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false)
            .setBeepEnabled(false)
            .setOrientationLocked(false)
        try {
            startActivityForResult(invoke, options.createScanIntent(activity), "codeScanned")
        } catch (e: Exception) {
            invoke.reject("The camera is unavailable. Check your camera settings and try again.")
        }
    }

    @ActivityCallback
    fun codeScanned(invoke: Invoke, result: ActivityResult) {
        if (result.data?.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false) == true) {
            return invoke.reject("Camera access is off. Allow it for StreamsPlease in the Android settings, or enter the code instead.")
        }
        val code = ScanIntentResult.parseActivityResult(result.resultCode, result.data).contents
        if (code == null) invoke.resolve() else invoke.resolveObject(code)
    }

    override fun onDestroy(activity: AppCompatActivity) {
        nearby.stop()
        back.remove()
        channel = null
        video?.dispose()
        video = null
        files.shutdown()
    }
}
