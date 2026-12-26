package io.github.roestzwiebler.purefin

import org.json.JSONArray

/** The shared Emby player uses music, #1 and an empty subtitle selection. */
object PlaybackContract {
    // dynaudnorm holds back f*g of sound before the first sample: 15.5 s by default. A
    // transcoding server has to produce that first, after every start and seek, so there
    // a shorter window (5.5 s) is used, with less gain to keep its sound close to the default.
    fun audioFilter(normalize: Boolean,transcode: Boolean) = if(!normalize) "" else if(transcode) "lavfi=[dynaudnorm=f=500:g=11:m=3]" else "lavfi=[dynaudnorm]"
    fun isVideo(type: String) = type.lowercase() !in setOf("audio","music")
    fun track(value: String): String {
        val normalized = value.removePrefix("#")
        return if(normalized.isBlank() || normalized.toIntOrNull()?.let { it < 0 } == true) "no" else normalized
    }
    /** The address in a `#,address` selection: a subtitle file the server delivers separately. */
    fun externalSubtitle(value: Any?): String? = value?.toString()?.takeIf { it.startsWith("#,") }?.substring(2)?.takeIf { it.isNotBlank() }
    /** The newest subtitle track mpv added from [url], from its `track-list`. */
    fun externalSubtitleTrack(tracks: JSONArray, url: String): Int? {
        var id: Int? = null
        for(index in 0 until tracks.length()) {
            val track = tracks.optJSONObject(index) ?: continue
            if(track.optString("type") == "sub" && track.optBoolean("external") && track.optString("external-filename") == url && track.has("id"))
                id = maxOf(id ?: 0,track.optInt("id"))
        }
        return id
    }
    /** How long a page message stays: the page's milliseconds within 0.5–30 s; a page that gives none gets 3 s. */
    fun noticeMillis(value: Any?): Long {
        val ms = (value as? Number)?.toDouble() ?: value?.toString()?.toDoubleOrNull()
        return if(ms == null || !ms.isFinite()) 3000 else ms.toLong().coerceIn(500,30000)
    }
    /** mpv's vertical subtitle placement: `sub-align-y` and `sub-pos`. */
    data class SubtitleVertical(val align: String, val position: Int)
    /**
     * The subtitle's own vertical position (0–150, 100 at the bottom edge) goes
     * before the placement's top or bottom, as on the desktop; -1 follows the placement.
     */
    fun subtitleVertical(placement: String?, position: Double): SubtitleVertical =
        if(position >= 0) SubtitleVertical("bottom",minOf(position,150.0).toInt())
        else SubtitleVertical(placement?.ifEmpty { null } ?: "bottom",100)
    /**
     * Where the HDR overlay puts a subtitle of [textHeight] for `sub-pos` [position]:
     * its bottom [position]% of the way down to the bottom margin, as libass places
     * it, and inside the video.
     */
    fun subtitleTop(videoHeight: Float, textHeight: Float, margin: Float, position: Double): Float {
        val bottom = (videoHeight - margin) * position.coerceIn(0.0,150.0).toFloat() / 100f
        return (bottom - textHeight).coerceIn(0f,(videoHeight - textHeight).coerceAtLeast(0f))
    }
    fun subtitleBackground(color: String, alpha: String) = "#" + alpha + color.removePrefix("#")
    /** Bitmap subtitles have no text for the HDR output's native subtitle layer. */
    fun isImageSubtitle(codec: String) = codec.lowercase() in setOf("hdmv_pgs_subtitle","dvd_subtitle","dvb_subtitle","xsub")
    /** A video filmed upright: its aspect, and the quarter turn a phone's clip carries (mpv's `video-params/rotate`). */
    fun isPortrait(aspect: Double, rotate: Int) = aspect > 0 && (if(rotate % 180 == 0) aspect else 1/aspect) < 1
    data class Size(val width: Int, val height: Int)
    /** The largest box of the given aspect inside the pane. */
    fun fit(width: Int, height: Int, aspect: Double): Size =
        if(aspect <= 0 || width <= 0 || height <= 0) Size(width,height)
        else if(width.toDouble()/height > aspect) Size((height*aspect).toInt(),height)
        else Size(width,(width/aspect).toInt())
    /** mpv sizes subtitles in pixels of a 720-line frame; the overlay scales them with the visible video. */
    data class SubtitleStyle(val height: Int, val fontSize: Double, val borderSize: Double) {
        private val scale = height / 720f
        val textSize = (fontSize * scale).toFloat()
        val border = (borderSize * scale).toFloat()
        val verticalMargin = 22 * scale
        val sideMargin = 25 * scale
    }
    /** mpv `video-params` / `video-target-params` fields the dynamic range notice reads. */
    data class ColorParams(val width: Int = 0, val height: Int = 0, val primaries: String = "", val gamma: String = "", val maxLuma: Double = 0.0)
    /**
     * The playback-start notice: HDR or SDR output, from what source. Same rules
     * and wording as the Apple clients (DynamicRangeSummary.swift); null until
     * both colorspaces are known.
     */
    fun dynamicRangeText(source: ColorParams, target: ColorParams, dolbyVisionProfile: Int, toneMapping: String): String? {
        if(source.gamma.isEmpty() || target.gamma.isEmpty()) return null
        val hdr = setOf("pq","hlg"); val sourceHdr = source.gamma in hdr; val targetHdr = target.gamma in hdr
        val format = if(dolbyVisionProfile > 0) tr(R.string.dr_dolby_vision_profile, "Dolby Vision profile %1\$d", dolbyVisionProfile) else if(source.gamma == "hlg") "HLG" else "HDR10"
        val mode = if(targetHdr) tr(R.string.dr_hdr_output, "HDR output · %1\$s", format)
            else if(sourceHdr) tr(R.string.dr_sdr_output_tonemap, "SDR output · %1\$s, tone mapping (%2\$s)", format, toneMapping.ifEmpty { tr(R.string.dr_tonemap_automatic, "automatic") })
            else tr(R.string.dr_sdr_playback, "SDR playback")
        val input = mutableListOf<String>()
        if(source.width > 0 && source.height > 0) input += "${source.width}×${source.height}"
        input += colorspace(source)
        // Mastering peaks are coded with small offsets (1000.6); report them in 10-nit steps.
        // MediaCodec hands mpv no mastering metadata, and mpv then reports PQ's 10000-nit ceiling.
        if(sourceHdr && source.maxLuma.isFinite() && source.maxLuma > 0 && source.maxLuma < 10000) input += "Master ${Math.round(source.maxLuma/10)*10} nits"
        // A PQ target's max-luma is the signal's ceiling, not the screen's.
        val output = mutableListOf(colorspace(target)); if(targetHdr) output += tr(R.string.dr_brightness_system, "Brightness is adapted to the screen by the system")
        return "$mode\n${tr(R.string.dr_source, "Source %1\$s", input.joinToString(" · "))}\n${tr(R.string.dr_output, "Output %1\$s", output.joinToString(" · "))}"
    }
    private fun colorspace(params: ColorParams): String {
        val primaries = mapOf("bt.709" to "BT.709","bt.2020" to "BT.2020","display-p3" to "Display P3","dci-p3" to "DCI-P3",
            "bt.601-525" to "BT.601","bt.601-625" to "BT.601","apple" to "Apple RGB","adobe" to "Adobe RGB")[params.primaries]
            ?: params.primaries.uppercase().ifEmpty { tr(R.string.dr_unknown, "unknown") }
        val transfer = mapOf("pq" to "PQ","hlg" to "HLG","srgb" to "sRGB","bt.1886" to "BT.1886","gamma2.2" to "Gamma 2.2",
            "gamma2.4" to "Gamma 2.4","linear" to "linear")[params.gamma] ?: params.gamma.ifEmpty { tr(R.string.dr_unknown, "unknown") }
        return "$primaries / $transfer"
    }
    /** An end of file this far from the duration is a stream cut short, not the credits. */
    const val EARLY_END_SECONDS = 10.0
    /**
     * The minutes left when a video's data ends long before the video does, otherwise null. The player closes as it does after the
     * last picture, which looks like leaving by itself. The margin is wider than the log's: a file whose header
     * promises a little too much must say nothing.
     */
    fun cutShortMinutes(video: Boolean, positionSeconds: Double?, durationSeconds: Double?): Int? {
        val position = positionSeconds?.takeIf { it.isFinite() && it >= 0 } ?: return null
        val duration = durationSeconds?.takeIf { it.isFinite() && it > 0 } ?: return null
        val left = duration-position
        if(!video || left <= CUT_SHORT_SECONDS) return null
        return Math.round(left/60).toInt().coerceAtLeast(1)
    }
    private const val CUT_SHORT_SECONDS = 60.0
    /**
     * The diagnostic line for a playback that ends: why and when, nothing else
     * (no title, address or account). A network stream cut short reaches mpv's
     * end of file as well; the time left tells it apart from a finished episode.
     */
    fun endRecord(cause: String, positionSeconds: Double?, durationSeconds: Double?, endOfFile: Boolean = false): String {
        val position = positionSeconds?.takeIf { it.isFinite() && it >= 0 }
        val duration = durationSeconds?.takeIf { it.isFinite() && it > 0 }
        fun seconds(value: Double?) = if(value == null) "unknown" else String.format(java.util.Locale.ROOT,"%.1fs",value)
        val left = if(position != null && duration != null) (duration-position).coerceAtLeast(0.0) else null
        val early = endOfFile && left != null && left > EARLY_END_SECONDS
        return "Player ended: $cause at ${seconds(position)} of ${seconds(duration)}" +
            (if(left != null) ", ${seconds(left)} left" else "") + (if(early) " (ended before the duration)" else "")
    }
}
