package app.streamsplease.bridge

import android.os.Handler
import android.util.Log
import dev.jdtech.mpv.MPVLib
import org.json.JSONObject

private const val TAG = "StreamsPlease"
private const val INTERVAL_MS = 1000L
private val texts = listOf("hwdec-current", "video-format", "video-params/pixelformat", "video-params/hw-pixelformat", "current-vo")
private val numbers = listOf("container-fps", "estimated-vf-fps", "avsync", "demuxer-cache-duration")
private val counts = listOf(
    "video-params/w", "video-params/h", "frame-drop-count", "decoder-frame-drop-count", "vo-delayed-frame-count"
)

internal class PlaybackCounters(private val main: Handler, private val engine: () -> MPVLib?) {
    private val sample = Runnable { report() }

    fun start() {
        stop()
        if (Log.isLoggable(TAG, Log.DEBUG)) main.postDelayed(sample, INTERVAL_MS)
    }

    fun stop() = main.removeCallbacks(sample)

    private fun report() {
        val mpv = engine() ?: return
        if (!Log.isLoggable(TAG, Log.DEBUG)) return
        Log.d(TAG, "counters " + read(mpv))
        main.postDelayed(sample, INTERVAL_MS)
    }

    private fun read(mpv: MPVLib) = JSONObject().apply {
        for (key in texts) put(key, mpv.getPropertyString(key)?.take(64))
        for (key in numbers) put(key, mpv.getPropertyDouble(key)?.takeIf { it.isFinite() })
        for (key in counts) put(key, mpv.getPropertyInt(key))
        put("paused-for-cache", mpv.getPropertyBoolean("paused-for-cache"))
    }
}
