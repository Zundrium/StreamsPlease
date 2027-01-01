package app.streamsplease.bridge

import android.media.MediaCodecInfo
import android.media.MediaCodecInfo.CodecProfileLevel
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.view.Display
import android.view.Display.HdrCapabilities

@Suppress("DEPRECATION")
internal fun displayHdrTypes(display: Display?): IntArray {
    if (display == null) return intArrayOf()
    if (Build.VERSION.SDK_INT >= 34) return display.mode.supportedHdrTypes
    return display.hdrCapabilities?.supportedHdrTypes ?: intArrayOf()
}

private val hevcProfiles = setOf(
    CodecProfileLevel.HEVCProfileMain10, CodecProfileLevel.HEVCProfileMain10HDR10,
    CodecProfileLevel.HEVCProfileMain10HDR10Plus
)

private fun decodesTenBit(codec: MediaCodecInfo): Boolean {
    if (codec.isEncoder || MediaFormat.MIMETYPE_VIDEO_HEVC !in codec.supportedTypes) return false
    if (Build.VERSION.SDK_INT >= 29 && !codec.isHardwareAccelerated) return false
    return runCatching {
        val capabilities = codec.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_HEVC)
        capabilities.profileLevels.any { it.profile in hevcProfiles }
    }.getOrDefault(false)
}

private val hasDecoder by lazy {
    MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any(::decodesTenBit)
}

internal fun playableHdrFormats(types: IntArray): List<String> {
    if (types.isEmpty() || !hasDecoder) return emptyList()
    return buildList {
        if (HdrCapabilities.HDR_TYPE_HDR10 in types || HdrCapabilities.HDR_TYPE_HDR10_PLUS in types) add("hdr10")
        if (HdrCapabilities.HDR_TYPE_HLG in types) add("hlg")
    }
}
