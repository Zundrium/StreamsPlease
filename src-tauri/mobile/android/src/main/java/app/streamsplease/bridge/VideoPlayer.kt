package app.streamsplease.bridge

import android.app.Activity
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import dev.jdtech.mpv.MPVLib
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
            "init" -> initialize(args.getString("language"), invoke)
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
        check(surface != null) { "Video surface is unavailable." }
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

    private fun initialize(language: String, invoke: Invoke) {
        if (engine != null) {
            if (surface != null) invoke.resolve() else invoke.reject("The video surface is not ready.")
            return
        }
        val root = webView.parent as? FrameLayout ?: return invoke.reject("Video window is unavailable.")
        val mpv = MPVLib.create(activity) ?: return invoke.reject("Cannot initialize Android libmpv.")
        engine = mpv
        mpv.configurePlayer(language)
        val listener = MpvEvents(mpv, main, emit, ::setPlaying) { engine === mpv }
        observer = listener
        mpv.observePlayback(listener)
        attachTexture(root, invoke)
    }

    private fun attachTexture(root: FrameLayout, invoke: Invoke) {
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

    private fun setViewport(args: JSObject) {
        viewport = args
        layout()
    }

    private fun layout() {
        val view = texture ?: return
        val margins = viewport
        if (margins == null) {
            view.alpha = 0f
            return
        }
        val frame = videoFrame(margins)
        view.alpha = if (frame != null) 1f else 0f
        view.keepScreenOn = playing && frame != null
        if (frame != null) view.layoutParams = frame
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
        if (value) counters.start() else counters.stop()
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
        releaseTexture()
    }

    private fun releaseTexture() {
        webView.removeOnLayoutChangeListener(resized)
        texture?.surfaceTextureListener = null
        texture?.let { (it.parent as? ViewGroup)?.removeView(it) }
        texture = null
        frameBeforeResize = null
        surface?.release()
        surface = null
        viewport = null
    }
}
