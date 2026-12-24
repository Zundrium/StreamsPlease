package app.streamsplease.bridge

import android.app.Activity
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import dev.jdtech.mpv.MPVLib
import dev.jdtech.mpv.MPVLib.MpvEvent
import dev.jdtech.mpv.MPVLib.MpvFormat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

internal class VideoPlayer(
    private val activity: Activity,
    private val webView: WebView,
    private val emit: (JSObject) -> Unit
) : TextureView.SurfaceTextureListener {
    private val main = Handler(Looper.getMainLooper())
    private var engine: MPVLib? = null
    private var observer: MPVLib.EventObserver? = null
    private var texture: TextureView? = null
    private var surface: Surface? = null
    private var frameBeforeResize: Long? = null
    private var pending: Invoke? = null
    private var viewport: JSObject? = null
    private var playing = false
    // Margins are ratios, so a rotation can change the size without a new viewport message.
    private val resized = View.OnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
        if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) main.post { layout() }
    }
    private val audio = activity.getSystemService(AudioManager::class.java)
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
        .setOnAudioFocusChangeListener({ change -> if (change < 0) pause() }, main)
        .build()

    fun run(invoke: Invoke) {
        val args = invoke.getArgs()
        val type = args.getString("type")
        if (type == "init") {
            initialize(args.getString("language"), invoke)
            return
        }
        if (type == "destroy") {
            dispose()
            return invoke.resolve()
        }
        val mpv = engine ?: return invoke.reject("The Android player is not initialized.")
        when (type) {
            "load" -> {
                check(surface != null) { "Video surface is unavailable." }
                val start = args.getInt("start")
                mpv.setPropertyBoolean("pause", true)
                mpv.command(arrayOf("loadfile", args.getString("url"), "replace", "-1", "start=" + start))
            }
            "seek" -> mpv.command(arrayOf("seek", args.getDouble("seconds").toString(), "absolute+exact"))
            "stop" -> {
                mpv.command(arrayOf("stop"))
                setPlaying(false)
            }
            "pause" -> {
                val paused = args.getBoolean("value")
                if (!paused && audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                    return invoke.reject("Audio is in use by another app.")
                }
                mpv.setPropertyBoolean("pause", paused)
            }
            "mute" -> mpv.setPropertyBoolean("mute", args.getBoolean("value"))
            "volume", "speed" -> mpv.setPropertyDouble(type, args.getDouble("value"))
            "audio" -> mpv.setPropertyString("aid", args.getString("value"))
            "subtitles" -> mpv.setPropertyString("sid", args.getString("value"))
            "language" -> mpv.setPropertyString("slang", args.getString("value"))
            "path" -> return resolve(invoke, mpv.getPropertyString("path"))
            "position" -> return resolve(invoke, mpv.getPropertyDouble("time-pos")?.takeIf { it.isFinite() })
            "buffering" -> return invoke.resolveObject(mpv.getPropertyBoolean("paused-for-cache") ?: true)
            "viewport" -> {
                viewport = args
                layout()
            }
            else -> return invoke.reject("Unknown Android playback control.")
        }
        invoke.resolve()
    }

    private fun resolve(invoke: Invoke, value: Any?) {
        if (value == null) invoke.resolve() else invoke.resolveObject(value)
    }

    private fun initialize(language: String, invoke: Invoke) {
        if (engine != null) {
            if (surface != null) invoke.resolve() else invoke.reject("The video surface is not ready.")
            return
        }
        val root = webView.parent as? FrameLayout ?: return invoke.reject("Video window is unavailable.")
        val mpv = MPVLib.create(activity) ?: return invoke.reject("Cannot initialize Android libmpv.")
        engine = mpv
        for ((key, value) in mapOf(
            "config" to "no", "load-scripts" to "no", "ytdl" to "no", "osc" to "no", "msg-level" to "all=warn",
            "input-default-bindings" to "no", "idle" to "yes", "keep-open" to "yes",
            "force-window" to "no", "ao" to "audiotrack,opensles", "vo" to "gpu",
            "gpu-context" to "android", "opengl-es" to "yes", "hwdec" to "mediacodec-copy",
            "cache" to "yes", "cache-pause" to "yes", "cache-pause-initial" to "yes",
            "cache-pause-wait" to "3", "demuxer-max-bytes" to "64MiB",
            "demuxer-max-back-bytes" to "16MiB", "cache-secs" to "60",
            "alang" to "jpn,eng,nld", "slang" to language, "pause" to "yes",
            "sub-auto" to "no", "audio-file-auto" to "no", "access-references" to "no"
        )) mpv.setOptionString(key, value)
        mpv.init()
        val listener = Events(mpv)
        observer = listener
        mpv.addObserver(listener)
        for (key in listOf("pause", "mute", "paused-for-cache")) mpv.observeProperty(key, MpvFormat.MPV_FORMAT_FLAG)
        for (key in listOf("time-pos", "duration", "volume", "speed")) mpv.observeProperty(key, MpvFormat.MPV_FORMAT_DOUBLE)
        for (key in listOf("media-title", "path")) mpv.observeProperty(key, MpvFormat.MPV_FORMAT_STRING)
        for (key in listOf("track-list", "chapter-list")) mpv.observeProperty(key, MpvFormat.MPV_FORMAT_NONE)
        pending = invoke
        val view = TextureView(activity)
        texture = view
        view.isOpaque = true
        view.surfaceTextureListener = this
        root.addView(view, 0, FrameLayout.LayoutParams(-1, -1))
        webView.addOnLayoutChangeListener(resized)
        layout()
        main.postDelayed({
            if (pending === invoke) dispose()
        }, 8000)
    }

    private fun layout() {
        val view = texture ?: return
        val margins = viewport
        if (margins == null) {
            view.alpha = 0f
            return
        }
        val width = webView.width
        val height = webView.height
        val left = (width * margins.getDouble("left")).roundToInt()
        val top = (height * margins.getDouble("top")).roundToInt()
        val w = width - left - (width * margins.getDouble("right")).roundToInt()
        val h = height - top - (height * margins.getDouble("bottom")).roundToInt()
        val shown = w > 0 && h > 0
        view.alpha = if (shown) 1f else 0f
        view.keepScreenOn = playing && shown
        if (shown) {
            view.layoutParams = FrameLayout.LayoutParams(w, h).apply {
                leftMargin = left
                topMargin = top
            }
        }
    }

    override fun onSurfaceTextureAvailable(target: SurfaceTexture, width: Int, height: Int) {
        val mpv = engine ?: return
        val window = Surface(target)
        surface = window
        mpv.attachSurface(window)
        mpv.setPropertyString("android-surface-size", width.toString() + "x" + height)
        mpv.setPropertyString("vo", "gpu")
        mpv.setPropertyString("force-window", "yes")
        pending?.resolve()
        pending = null
    }

    override fun onSurfaceTextureSizeChanged(target: SurfaceTexture, width: Int, height: Int) {
        val mpv = engine ?: return
        if (target !== texture?.surfaceTexture || surface == null) return
        frameBeforeResize = if (playing) null else target.timestamp
        mpv.setPropertyString("android-surface-size", width.toString() + "x" + height)
    }

    override fun onSurfaceTextureUpdated(target: SurfaceTexture) {
        val previous = frameBeforeResize ?: return
        texture?.postOnAnimation {
            if (previous != frameBeforeResize || target !== texture?.surfaceTexture || target.timestamp == previous) return@postOnAnimation
            frameBeforeResize = null
            if (!playing) engine?.setPropertyString("android-surface-size", "")
        }
    }

    override fun onSurfaceTextureDestroyed(target: SurfaceTexture): Boolean {
        frameBeforeResize = null
        if (surface != null) {
            engine?.setPropertyString("vo", "null")
            engine?.setPropertyString("force-window", "no")
            engine?.detachSurface()
            surface?.release()
            surface = null
        }
        return true
    }

    private fun setPlaying(value: Boolean) {
        playing = value
        texture?.keepScreenOn = value && texture?.alpha == 1f
        if (!value) audio.abandonAudioFocusRequest(focus)
    }

    fun pause() {
        engine?.setPropertyBoolean("pause", true)
        setPlaying(false)
    }

    fun dispose() {
        pending?.reject("Android did not create a video surface in time.")
        pending = null
        setPlaying(false)
        val mpv = engine
        engine = null
        observer?.let { mpv?.removeObserver(it) }
        observer = null
        mpv?.destroy()
        webView.removeOnLayoutChangeListener(resized)
        texture?.surfaceTextureListener = null
        texture?.let { (it.parent as? ViewGroup)?.removeView(it) }
        texture = null
        frameBeforeResize = null
        surface?.release()
        surface = null
        viewport = null
    }

    private inner class Events(private val mpv: MPVLib) : MPVLib.EventObserver {
        private var lastTime = 0L
        private var position: Double? = null
        private val publishPosition = Runnable {
            if (engine === mpv) position?.let {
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
            main.post { if (engine === mpv) task() }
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
                "track-list" -> send(property, tracks())
                "chapter-list" -> send(property, chapters())
                "time-pos" -> {
                    clearPosition()
                    send(property, null)
                }
                "duration", "media-title", "path" -> send(property, null)
            }
        }

        override fun eventProperty(property: String, value: Long) {}
        override fun eventProperty(property: String, value: String) = dispatch { send(property, value.take(4096)) }

        override fun eventProperty(property: String, value: Boolean) = dispatch {
            if (property == "pause") setPlaying(!value)
            send(property, value)
        }

        override fun eventProperty(property: String, value: Double) = dispatch {
            if (!value.isFinite()) return@dispatch
            if (property == "time-pos") {
                val queued = position != null
                position = value
                if (!queued) main.postAtTime(publishPosition, lastTime + 150L)
            } else send(property, value)
        }

        override fun event(eventId: Int) = dispatch {
            val name = when (eventId) {
                MpvEvent.MPV_EVENT_START_FILE -> "start-file"
                MpvEvent.MPV_EVENT_END_FILE -> "end-file"
                MpvEvent.MPV_EVENT_FILE_LOADED -> "file-loaded"
                MpvEvent.MPV_EVENT_PLAYBACK_RESTART -> "playback-restart"
                MpvEvent.MPV_EVENT_VIDEO_RECONFIG -> "video-reconfig"
                else -> return@dispatch
            }
            val message = JSObject().apply { put("event", name) }
            if (name == "start-file" || name == "end-file") clearPosition()
            if (name == "end-file" && opening) message.put("reason", "error")
            if (name == "start-file" || name == "file-loaded" || name == "end-file") opening = name == "start-file"
            emit(message)
        }

        private fun tracks(): JSONArray {
            val items = JSONArray()
            val count = (mpv.getPropertyInt("track-list/count") ?: 0).coerceIn(0, 128)
            for (index in 0 until count) {
                val key = "track-list/" + index + "/"
                val id = mpv.getPropertyInt(key + "id") ?: continue
                val type = mpv.getPropertyString(key + "type") ?: continue
                if (type !in listOf("video", "sub", "audio")) continue
                items.put(JSONObject().apply {
                    put("id", id)
                    put("type", type)
                    put("title", mpv.getPropertyString(key + "title")?.take(256))
                    put("lang", mpv.getPropertyString(key + "lang")?.take(32))
                    put("codec", mpv.getPropertyString(key + "codec")?.take(64))
                    put("selected", mpv.getPropertyBoolean(key + "selected") == true)
                    put("external", mpv.getPropertyBoolean(key + "external") == true)
                })
            }
            return items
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
}
