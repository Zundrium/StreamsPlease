package app.streamsplease.bridge

import dev.jdtech.mpv.MPVLib
import dev.jdtech.mpv.MPVLib.MpvFormat

private val options = mapOf(
    "config" to "no",
    "load-scripts" to "no",
    "ytdl" to "no",
    "osc" to "no",
    "msg-level" to "all=warn",
    "input-default-bindings" to "no",
    "idle" to "yes",
    "keep-open" to "yes",
    "force-window" to "no",
    "ao" to "audiotrack,opensles",
    "vo" to "gpu",
    "gpu-context" to "android",
    "opengl-es" to "yes",
    "hwdec" to "mediacodec-copy",
    "cache" to "yes",
    "cache-pause" to "yes",
    "cache-pause-initial" to "yes",
    "cache-pause-wait" to "3",
    "demuxer-max-bytes" to "64MiB",
    "demuxer-max-back-bytes" to "16MiB",
    "cache-secs" to "60",
    "alang" to "jpn,eng,nld"
)

private val televisionOptions = mapOf(
    "hwdec" to "mediacodec,mediacodec-copy",
    "scale" to "bilinear",
    "dscale" to "bilinear",
    "dither" to "no",
    "correct-downscaling" to "no",
    "linear-downscaling" to "no",
    "sigmoid-upscaling" to "no",
    "hdr-compute-peak" to "no",
    "allow-delayed-peak-detect" to "yes",
    "vd-lavc-skiploopfilter" to "nonref"
)

internal fun MPVLib.configurePlayer(language: String, television: Boolean, hdr: Boolean) {
    val selected = if (television) options + televisionOptions else options
    for ((key, value) in selected) setOptionString(key, value)
    if (hdr) {
        setOptionString("vo", "null")
        setOptionString("hwdec", "mediacodec")
    }
    setOptionString("slang", language)
    setOptionString("pause", "yes")
    setOptionString("sub-auto", "no")
    setOptionString("audio-file-auto", "no")
    setOptionString("access-references", "no")
    init()
}

internal fun MPVLib.observePlayback(listener: MPVLib.EventObserver, hdr: Boolean) {
    addObserver(listener)
    if (hdr) {
        observeProperty("sub-text", MpvFormat.MPV_FORMAT_STRING)
        observeProperty("video-params/aspect", MpvFormat.MPV_FORMAT_DOUBLE)
    }
    for (key in listOf("pause", "mute", "paused-for-cache")) observeProperty(key, MpvFormat.MPV_FORMAT_FLAG)
    for (key in listOf("time-pos", "duration", "volume", "speed")) observeProperty(key, MpvFormat.MPV_FORMAT_DOUBLE)
    for (key in listOf("media-title", "path", "video-params/gamma")) observeProperty(key, MpvFormat.MPV_FORMAT_STRING)
    for (key in listOf("track-list", "chapter-list")) observeProperty(key, MpvFormat.MPV_FORMAT_NONE)
}
