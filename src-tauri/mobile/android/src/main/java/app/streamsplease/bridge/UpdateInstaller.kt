package app.streamsplease.bridge

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import app.tauri.plugin.Invoke
import java.io.File
import java.security.MessageDigest

private const val PERMISSION_NEEDED =
    "Allow StreamsPlease to install unknown apps in your TV's security or privacy settings, then try again."

internal class UpdateInstaller(private val activity: Activity, private val television: Boolean) {
    private var pendingInstall: (() -> Unit)? = null

    fun resume() {
        val install = pendingInstall
        pendingInstall = null
        install?.invoke()
    }

    fun install(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val apk = File(args.getString("path"))
            if (sha256(apk) != args.getString("sha256")) {
                apk.delete()
                return invoke.reject("The downloaded update is damaged. Try again.")
            }
            val intent = installIntent(apk)
            activity.runOnUiThread { installWhenReady(invoke, intent) }
        } catch (e: Exception) {
            invoke.reject("The downloaded update could not be opened.")
        }
    }

    private fun installIntent(apk: File): Intent {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
        return Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    private fun installWhenReady(invoke: Invoke, intent: Intent) {
        // Android blocks opening the installer while the app is in the background.
        val state = (activity as AppCompatActivity).lifecycle.currentState
        if (state.isAtLeast(Lifecycle.State.RESUMED)) startInstall(invoke, intent)
        else pendingInstall = { startInstall(invoke, intent) }
    }

    private fun startInstall(invoke: Invoke, intent: Intent) {
        if (!television || mayInstall() || !openPermissionSettings()) return openInstaller(invoke, intent)
        pendingInstall = {
            if (mayInstall()) openInstaller(invoke, intent) else invoke.reject(PERMISSION_NEEDED)
        }
    }

    private fun mayInstall() = activity.packageManager.canRequestPackageInstalls()

    private fun openPermissionSettings(): Boolean {
        val app = Uri.parse("package:${activity.packageName}")
        return listOf(
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, app),
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES),
            Intent(Settings.ACTION_SECURITY_SETTINGS)
        ).any(::open)
    }

    private fun open(intent: Intent): Boolean {
        return try {
            activity.startActivity(intent)
            true
        } catch (e: RuntimeException) {
            false
        }
    }

    private fun openInstaller(invoke: Invoke, intent: Intent) {
        when {
            open(intent) -> invoke.resolve()
            television && !mayInstall() -> invoke.reject(PERMISSION_NEEDED)
            else -> invoke.reject("Android's installer is unavailable.")
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { stream ->
            val chunk = ByteArray(65536)
            while (true) {
                val count = stream.read(chunk)
                if (count < 0) break
                digest.update(chunk, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
