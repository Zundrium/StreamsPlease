package app.streamsplease.bridge

import android.os.Handler
import android.os.SystemClock
import app.tauri.plugin.JSObject
import dev.jdtech.mpv.MPVLib
import dev.jdtech.mpv.MPVLib.MpvEvent
import org.json.JSONArray
import org.json.JSONObject

internal class MpvEvents(
    private val mpv: MPVLib,
    private val main: Handler,
    private val positionInterval: Long,
    private val emit: (JSObject) -> Unit,
    private val setPlaying: (Boolean) -> Unit,
    private val hdr: HdrOutput?,
    private val isCurrent: () -> Boolean
) : MPVLib.EventObserver {
    private var lastTime = 0L
    private var position: Double? = null
    private val publishPosition = Runnable {
        if (isCurrent()) position?.let {
            lastTime = SystemClock.uptimeMillis()
            send("time-pos", it)
        }
        position = null
    }
    private var opening = false

    private fun clearPosition() {
        main.removeCallbacks(publishPosition)
        position = null
        lastTime = 0L
    }

    private fun dispatch(task: () -> Unit) {
        main.post { if (isCurrent()) task() }
    }

    private fun send(name: String, value: Any?) {
        emit(JSObject().apply {
            put("event", "property-change")
            put("name", name)
            put("data", value ?: JSONObject.NULL)
        })
    }

    override fun eventProperty(property: String) = dispatch {
        when (property) {
            "sub-text" -> hdr?.caption("")
            "track-list" -> send(property, tracks())
            "chapter-list" -> send(property, chapters())
            "time-pos" -> {
                clearPosition()
                send(property, null)
            }
            "duration", "media-title", "path", "video-params/gamma" -> send(property, null)
        }
    }

    override fun eventProperty(property: String, value: Long) {}
    override fun eventProperty(property: String, value: String) = dispatch {
        if (property == "sub-text") hdr?.caption(value) else send(property, value.take(4096))
    }

    override fun eventProperty(property: String, value: Boolean) = dispatch {
        if (property == "pause") setPlaying(!value)
        send(property, value)
    }

    override fun eventProperty(property: String, value: Double) = dispatch {
        if (!value.isFinite()) return@dispatch
        if (property == "video-params/aspect") hdr?.aspect = value
        else if (property == "time-pos") {
            val queued = position != null
            position = value
            if (!queued) main.postAtTime(publishPosition, lastTime + positionInterval)
        } else send(property, value)
    }

    private fun eventName(id: Int) = when (id) {
        MpvEvent.MPV_EVENT_START_FILE -> "start-file"
        MpvEvent.MPV_EVENT_END_FILE -> "end-file"
        MpvEvent.MPV_EVENT_FILE_LOADED -> "file-loaded"
        MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> "playback-restart"
        MpvEvent.MPV_EVENT_VIDEO_RECONFIG -> "video-reconfig"
        else -> null
    }

    private fun directVideoStarted(): Boolean {
        if (hdr == null) {
            mpv.getPropertyString("video-params/gamma")?.let { send("video-params/gamma", it) }
            return true
        }
        if (!hdr.ready) return false
        if (mpv.getPropertyBoolean("vo-configured") == true &&
            mpv.getPropertyString("current-vo") == "mediacodec_embed") return true
        mpv.setPropertyBoolean("pause", true)
        emit(JSObject().apply {
            put("event", "end-file")
            put("reason", "error")
        })
        return false
    }

    override fun event(eventId: Int) = dispatch {
        val name = eventName(eventId) ?: return@dispatch
        if (name == "playback-restart" && !directVideoStarted()) return@dispatch
        val message = JSObject().apply { put("event", name) }
        if (name == "start-file" || name == "end-file") {
            clearPosition()
            hdr?.caption("")
        }
        if (name == "end-file" && opening) message.put("reason", "error")
        if (name == "start-file" || name == "file-loaded" || name == "end-file") opening = name == "start-file"
        emit(message)
    }

    private fun tracks(): JSONArray {
        val items = JSONArray()
        val count = (mpv.getPropertyInt("track-list/count") ?: 0).coerceIn(0, 128)
        for (index in 0 until count) {
            track("track-list/$index/")?.let { items.put(it) }
        }
        return items
    }

    private fun track(key: String): JSONObject? {
        val id = mpv.getPropertyInt(key + "id") ?: return null
        val type = mpv.getPropertyString(key + "type") ?: return null
        if (type !in listOf("video", "sub", "audio")) return null
        return JSONObject().apply {
            put("id", id)
            put("type", type)
            put("title", mpv.getPropertyString(key + "title")?.take(256))
            put("lang", mpv.getPropertyString(key + "lang")?.take(32))
            put("codec", mpv.getPropertyString(key + "codec")?.take(64))
            put("selected", mpv.getPropertyBoolean(key + "selected") == true)
            put("external", mpv.getPropertyBoolean(key + "external") == true)
        }
    }

    private fun chapters(): JSONArray {
        val items = JSONArray()
        val count = (mpv.getPropertyInt("chapter-list/count") ?: 0).coerceIn(0, 256)
        for (index in 0 until count) {
            val key = "chapter-list/" + index + "/"
            val time = mpv.getPropertyDouble(key + "time")?.takeIf { it.isFinite() } ?: continue
            items.put(JSONObject().apply {
                put("time", time)
                put("title", mpv.getPropertyString(key + "title")?.take(256))
            })
        }
        return items
    }
}
