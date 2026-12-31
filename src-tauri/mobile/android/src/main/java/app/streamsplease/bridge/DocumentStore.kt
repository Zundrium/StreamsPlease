package app.streamsplease.bridge

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import app.tauri.plugin.JSObject
import java.io.ByteArrayOutputStream

internal class DocumentStore(private val resolver: ContentResolver) {
    val access = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    private fun document(uri: Uri?): Uri {
        require(uri != null && uri.scheme == "content" && !uri.authority.isNullOrBlank())
        return uri
    }

    private fun profileUri(value: String): Uri {
        val uri = document(Uri.parse(value))
        if (resolver.persistedUriPermissions.none { it.uri == uri && it.isReadPermission && it.isWritePermission }) {
            throw SecurityException()
        }
        return uri
    }

    private fun displayName(uri: Uri): String? =
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0)?.take(256) else null
        }

    fun selectProfile(intent: Intent): JSObject {
        val uri = document(intent.data)
        if (intent.flags and access != access) throw SecurityException()
        val name = displayName(uri)
        resolver.takePersistableUriPermission(uri, access)
        return JSObject().apply {
            put("uri", uri.toString())
            put("name", name ?: "StreamsPlease.profile.json")
        }
    }

    fun readProfile(value: String) = read(profileUri(value), 8_000_000)

    fun writeProfile(value: String, contents: String) = write(profileUri(value), contents)

    fun releaseProfile(value: String) {
        resolver.releasePersistableUriPermission(profileUri(value), access)
    }

    fun readLibrary(uri: Uri?) = read(document(uri), 5_000_000)

    fun readNamed(value: Uri?, limit: Int): JSObject {
        val uri = document(value)
        return JSObject().apply {
            put("name", displayName(uri) ?: "")
            put("document", read(uri, limit))
        }
    }

    fun export(uri: Uri?, contents: String) = write(document(uri), contents)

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
}
