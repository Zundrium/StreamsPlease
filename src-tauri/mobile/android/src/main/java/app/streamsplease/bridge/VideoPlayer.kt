package app.streamsplease.bridge

import android.app.Activity
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import dev.jdtech.mpv.MPVLib
import kotlin.math.roundToInt

internal class VideoPlayer(
    private val activity: Activity,
    private val webView: WebView,
    private val television: Boolean,
    private val emit: (JSObject) -> Unit
) : VideoOutputHost {
    private val main = Handler(Looper.getMainLooper())
    private var engine: MPVLib? = null
    private var observer: MPVLib.EventObserver? = null
    private var output: VideoOutput? = null
    private var pending: Invoke? = null
    private var viewport: JSObject? = null
    override var playing = false
        private set
    private val counters = PlaybackCounters(main) { engine }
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
        when (val type = args.getString("type")) {
            "init" -> initialize(args.getString("language"), args.getBoolean("hdr"), invoke)
            "destroy" -> {
                dispose()
                invoke.resolve()
            }
            else -> {
                val mpv = engine ?: return invoke.reject("The Android player is not initialized.")
                control(mpv, type, args, invoke)
            }
        }
    }

    private fun control(mpv: MPVLib, type: String, args: JSObject, invoke: Invoke) {
        when (type) {
            "load" -> load(mpv, args)
            "seek" -> mpv.command(arrayOf("seek", args.getDouble("seconds").toString(), "absolute+exact"))
            "stop" -> stop(mpv)
            "pause" -> return setPaused(mpv, args.getBoolean("value"), invoke)
            "viewport" -> setViewport(args)
            "path" -> return resolve(invoke, mpv.getPropertyString("path"))
            "position" -> return resolve(invoke, mpv.getPropertyDouble("time-pos")?.takeIf { it.isFinite() })
            "buffering" -> return invoke.resolveObject(mpv.getPropertyBoolean("paused-for-cache") ?: true)
            else -> return changeSetting(mpv, type, args, invoke)
        }
        invoke.resolve()
    }

    private fun load(mpv: MPVLib, args: JSObject) {
        check(output?.ready == true) { "Video surface is unavailable." }
        val start = args.getInt("start")
        mpv.setPropertyBoolean("pause", true)
        mpv.command(arrayOf("loadfile", args.getString("url"), "replace", "-1", "start=" + start))
    }

    private fun stop(mpv: MPVLib) {
        mpv.command(arrayOf("stop"))
        setPlaying(false)
    }

    private fun setPaused(mpv: MPVLib, paused: Boolean, invoke: Invoke) {
        if (!paused && audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
            return invoke.reject("Audio is in use by another app.")
        }
        mpv.setPropertyBoolean("pause", paused)
        invoke.resolve()
    }

    private fun changeSetting(mpv: MPVLib, type: String, args: JSObject, invoke: Invoke) {
        when (type) {
            "mute" -> mpv.setPropertyBoolean("mute", args.getBoolean("value"))
            "volume", "speed" -> mpv.setPropertyDouble(type, args.getDouble("value"))
            "audio" -> mpv.setPropertyString("aid", args.getString("value"))
            "subtitles" -> mpv.setPropertyString("sid", args.getString("value"))
            "language" -> mpv.setPropertyString("slang", args.getString("value"))
            else -> return invoke.reject("Unknown Android playback control.")
        }
        invoke.resolve()
    }

    private fun resolve(invoke: Invoke, value: Any?) {
        if (value == null) invoke.resolve() else invoke.resolveObject(value)
    }

    private fun initialize(language: String, hdr: Boolean, invoke: Invoke) {
        if (engine != null) {
            if (output?.ready == true) invoke.resolve() else invoke.reject("The video surface is not ready.")
            return
        }
        val root = webView.parent as? FrameLayout ?: return invoke.reject("Video window is unavailable.")
        val mpv = MPVLib.create(activity) ?: return invoke.reject("Cannot initialize Android libmpv.")
        engine = mpv
        mpv.configurePlayer(language, television, hdr)
        val target = if (hdr) HdrOutput(activity, this) else createVideoOutput(activity, television, this)
        output = target
        observe(mpv, target as? HdrOutput)
        attachOutput(root, target, invoke)
    }

    private fun observe(mpv: MPVLib, hdr: HdrOutput?) {
        val listener = MpvEvents(mpv, main, if (television) 250L else 150L, emit, ::setPlaying, hdr) { engine === mpv }
        observer = listener
        mpv.observePlayback(listener, hdr != null)
    }

    private fun attachOutput(root: FrameLayout, target: VideoOutput, invoke: Invoke) {
        pending = invoke
        root.addView(target.view, 0, FrameLayout.LayoutParams(-1, -1))
        webView.addOnLayoutChangeListener(resized)
        layout()
        main.postDelayed({
            if (pending === invoke) dispose()
        }, 8000)
    }

    private fun setViewport(args: JSObject) {
        viewport = args
        layout()
    }

    private fun layout() {
        val target = output ?: return
        val margins = viewport
        if (margins == null) {
            target.visible = false
            return
        }
        val frame = videoFrame(margins)
        target.visible = frame != null
        target.view.keepScreenOn = playing && frame != null
        if (frame != null) target.view.layoutParams = frame
    }

    private fun videoFrame(margins: JSObject): FrameLayout.LayoutParams? {
        val width = webView.width
        val height = webView.height
        val left = (width * margins.getDouble("left")).roundToInt()
        val top = (height * margins.getDouble("top")).roundToInt()
        val w = width - left - (width * margins.getDouble("right")).roundToInt()
        val h = height - top - (height * margins.getDouble("bottom")).roundToInt()
        if (w <= 0 || h <= 0) return null
        return FrameLayout.LayoutParams(w, h).apply {
            leftMargin = left
            topMargin = top
        }
    }

    override fun attachSurface(surface: Surface, width: Int, height: Int) {
        val mpv = engine ?: return
        mpv.attachSurface(surface)
        resizeSurface(width, height)
        val hdr = output is HdrOutput
        mpv.setPropertyString("vo", if (hdr) "mediacodec_embed" else "gpu")
        if (!hdr) mpv.setPropertyString("force-window", "yes")
        pending?.resolve()
        pending = null
    }

    override fun resizeSurface(width: Int, height: Int) {
        engine?.setPropertyString("android-surface-size", width.toString() + "x" + height)
    }

    override fun redrawSurface() {
        engine?.setPropertyString("android-surface-size", "")
    }

    override fun detachSurface() {
        engine?.setPropertyString("vo", "null")
        engine?.setPropertyString("force-window", "no")
        engine?.detachSurface()
    }

    private fun setPlaying(value: Boolean) {
        playing = value
        if (value) counters.start() else counters.stop()
        output?.let { it.view.keepScreenOn = value && it.visible }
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
        releaseOutput()
    }

    private fun releaseOutput() {
        webView.removeOnLayoutChangeListener(resized)
        output?.release()
        output = null
        viewport = null
    }
}
