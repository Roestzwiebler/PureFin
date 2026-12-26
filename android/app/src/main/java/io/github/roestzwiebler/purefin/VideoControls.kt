package io.github.roestzwiebler.purefin

import android.app.AlertDialog
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.MotionEvent
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

class VideoControls(private val activity: MainActivity,private val player: PlaybackController) : FrameLayout(activity) {
    private var accent = PlayerAccent.DEFAULT
    private val ripples = mutableListOf<RippleDrawable>()
    private val accentButtons = mutableListOf<GradientDrawable>()
    private data class IconSpec(val view: ImageButton, val baseIconDp: Int, val primary: Boolean)
    private val scaledIcons = mutableListOf<IconSpec>()
    private val title = TextView(activity).apply { setTextColor(Color.WHITE); textSize = 16f; maxLines = 1; ellipsize = TextUtils.TruncateAt.END; gravity = Gravity.CENTER_VERTICAL }
    private val time = TextView(activity).apply { setTextColor(Color.WHITE); textSize = 13f }
    private val pause = iconButton(R.drawable.ic_player_pause, tr(R.string.player_pause, "Pause"), 32, true) { player.dispatch(if(player.state.paused) "play" else "pause",JSONArray()) }
    private val seek = SeekBar(activity).apply { contentDescription = tr(R.string.player_playback_position, "Playback position"); minimumHeight = dp(48) }
    private var dragging = false
    private val controls = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,intArrayOf(0x10101010,0xe0101010.toInt())) }
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    private lateinit var header: LinearLayout
    private var lastPaused = true
    private var touching = false
    private var safeInsets = EdgeInsets()
    private var menuOpen = false
    private var unlockingTouch = false
    private val previous = iconButton(R.drawable.ic_player_skip_prev, tr(R.string.player_previous, "Previous")) { episodeQueue().previousId?.let(activity::selectPlaylistItem) }
    private val next = iconButton(R.drawable.ic_player_skip_next, tr(R.string.player_next, "Next")) { episodeQueue().nextId?.let(activity::selectPlaylistItem) }
    private val episodes = iconButton(R.drawable.ic_player_episodes, tr(R.string.player_episodes, "Episodes")) { episodeMenu() }
    private val unlock = button(tr(R.string.player_long_press_unlock, "Long press: unlock")) { showUnlock() }.apply {
        visibility = View.GONE
        contentDescription = tr(R.string.player_long_press_unlock_desc, "Long press to unlock")
        setOnLongClickListener { unlockTouch(); true }
    }
    // Names the way it turns the screen to.
    private val turn = iconButton(R.drawable.ic_player_rotate, tr(R.string.player_orientation_portrait, "Portrait")) { activity.turnPlayback() }
    private val smallWindow = iconButton(R.drawable.ic_player_pip, tr(R.string.player_pip, "Picture-in-picture")) { activity.enterSmallWindow() }.apply { contentDescription = tr(R.string.player_pip_desc, "Keep playing in a small window (picture-in-picture)"); visibility = if(activity.smallWindowSupported) View.VISIBLE else View.GONE }
    private val loadingLabel = TextView(activity).apply {
        setTextColor(Color.WHITE); textSize = 14f; gravity = Gravity.CENTER
    }
    private val spinner = ProgressBar(activity).apply {
        isIndeterminate = true; indeterminateTintList = ColorStateList.valueOf(accent)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val loadingIndicator = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
        setPadding(dp(24),dp(20),dp(24),dp(18))
        background = GradientDrawable().apply { setColor(0xc0101010.toInt()); cornerRadius = dp(16).toFloat() }
        visibility = View.GONE; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        addView(spinner,LinearLayout.LayoutParams(dp(44),dp(44)))
        addView(loadingLabel,LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT).apply { topMargin = dp(12) })
    }
    private val gestureFeedback = TextView(activity).apply {
        setTextColor(Color.WHITE); textSize=20f; gravity=Gravity.CENTER; setPadding(dp(20),dp(14),dp(20),dp(14))
        background=GradientDrawable().apply { setColor(0xdc101010.toInt());cornerRadius=dp(14).toFloat() };visibility=View.GONE
        importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val hideFeedback = Runnable { gestureFeedback.visibility=View.GONE }
    private val danmakuStatus = TextView(activity).apply {
        setTextColor(Color.WHITE);textSize=14f;gravity=Gravity.CENTER
        setPadding(dp(16),dp(12),dp(16),dp(12));visibility=View.GONE
        background=GradientDrawable().apply { setColor(0xdc101010.toInt());cornerRadius=dp(12).toFloat() }
        accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val hideDanmakuStatus = Runnable { danmakuStatus.visibility=View.GONE }
    // Watch-together messages and the player's own notices. A native label rather than
    // mpv's OSD, which HDR output (MediaCodec straight to the surface) does not draw.
    private val notice = TextView(activity).apply {
        setTextColor(Color.WHITE);textSize=14f;gravity=Gravity.CENTER
        setPadding(dp(16),dp(10),dp(16),dp(10));visibility=View.GONE
        background=GradientDrawable().apply { setColor(0xdc101010.toInt());cornerRadius=dp(12).toFloat() }
        accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val hideNotice = Runnable { notice.visibility=View.GONE }
    // PureFin: diagnostic stats overlay ("More -> Stats").
    private var statsShown = false
    private var statsTick = 0
    private val stats = TextView(activity).apply {
        setTextColor(Color.WHITE); textSize = 11f; typeface = android.graphics.Typeface.MONOSPACE; visibility = View.GONE
        setPadding(dp(10),dp(8),dp(10),dp(8)); background = GradientDrawable().apply { setColor(0xb0000000.toInt()); cornerRadius = dp(8).toFloat() }
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val messages = LinearLayout(activity).apply { orientation=LinearLayout.VERTICAL;gravity=Gravity.CENTER_HORIZONTAL }
    private val skipOutline = GradientDrawable().apply { cornerRadius=dp(12).toFloat();setColor(0xb8101010.toInt());setStroke(dp(1),accent) }
    // Emby's intro marker: offered while the video is inside the intro (PlaybackController).
    private val skipIntro = button(tr(R.string.player_skip_intro, "Skip intro")) { player.skipIntro() }.apply {
        visibility=View.GONE;setTypeface(typeface,android.graphics.Typeface.BOLD)
        // Over the picture rather than on the bar: a backing and an outline, as on the desktop.
        background=RippleDrawable(ColorStateList.valueOf(PlayerAccent.ripple(accent)),skipOutline,null).also { ripples += it }
    }
    private val gestures = PlayerGestures(activity,player,{ performClick() },{ text ->
        handler.removeCallbacks(hideFeedback);gestureFeedback.text=text;gestureFeedback.visibility=if(text.isEmpty()) View.GONE else View.VISIBLE
        if(text.isNotEmpty() && !touching) handler.postDelayed(hideFeedback,1000)
    })
    private val hide = Runnable { if(!dragging && !touching && !menuOpen && hasWindowFocus() && !player.state.paused) setControlsVisible(false) }
    private fun setControlsVisible(shown: Boolean) { header.visibility = if(shown && !activity.playbackTouchLocked) View.VISIBLE else View.GONE; controls.visibility = header.visibility; placeSkipIntro() }
    private fun scheduleHide() { handler.removeCallbacks(hide); if(!player.state.paused && !dragging && !touching && !menuOpen) handler.postDelayed(hide,3500) }
    fun showControls() { if(activity.playbackTouchLocked) { setControlsVisible(false); showUnlock() } else { setControlsVisible(true); updateLoadingIndicator(); scheduleHide() } }
    fun showUnlock() { unlock.visibility = if(activity.playbackTouchLocked) View.VISIBLE else View.GONE }
    private fun lockTouch() {
        cancelGesture(); handler.removeCallbacks(hide); handler.removeCallbacks(hideFeedback); gestureFeedback.visibility = View.GONE
        activity.playbackTouchLocked = true; setControlsVisible(false); showUnlock(); refreshIntroSkip()
        unlock.announceForAccessibility(tr(R.string.player_touch_lock_announced, "Touch lock is on, long press to unlock"))
    }
    fun unlockTouch() { activity.playbackTouchLocked = false; unlock.visibility = View.GONE; if(player.state.active) showControls(); refreshIntroSkip() }
    fun controlsVisible() = controls.visibility == View.VISIBLE
    fun playbackStarted() { post { if(player.state.active && player.isVideo()) gestures.playbackStarted() } }
    fun cancelGesture() { touching = false; gestures.cancelTouch() }
    fun playbackHidden() { touching = false; gestures.suspend();gestureFeedback.visibility=View.GONE;loadingIndicator.visibility=View.GONE;handler.removeCallbacks(hideDanmakuStatus);danmakuStatus.visibility=View.GONE;handler.removeCallbacks(hideNotice);notice.visibility=View.GONE;skipIntro.visibility=View.GONE }
    fun showDanmakuStatus(text: String): Boolean {
        if(!player.state.active || !player.isVideo() || visibility!=View.VISIBLE) return false
        handler.removeCallbacks(hideDanmakuStatus);danmakuStatus.text=text;danmakuStatus.visibility=View.VISIBLE
        handler.postDelayed(hideDanmakuStatus,5000)
        return true
    }
    /** A message over the video for [ms]. Like mpv's OSD it belongs to the video: none while the page is shown instead. */
    fun showNotice(text: String,ms: Long) {
        if(!player.state.active || !player.isVideo() || !isShown) return
        handler.removeCallbacks(hideNotice);notice.text=text;notice.visibility=View.VISIBLE
        handler.postDelayed(hideNotice,ms)
    }
    /** The "Skip intro" button, while the player offers it; a keyboard or remote gets its focus. */
    fun refreshIntroSkip() {
        val shown = player.introSkipOffered() && !activity.playbackTouchLocked
        if(shown) { placeSkipIntro(); player.introSkipLabel().let { if(skipIntro.text != it) skipIntro.text = it } }
        if((skipIntro.visibility == View.VISIBLE) == shown) return
        skipIntro.visibility = if(shown) View.VISIBLE else View.GONE
        if(shown && !isInTouchMode) skipIntro.requestFocus()
    }
    // Bottom right, above the controls while they are shown.
    private fun placeSkipIntro() {
        val params = skipIntro.layoutParams as? LayoutParams ?: return
        val bottom = (if(controlsVisible()) controls.height else safeInsets.bottom) + dp(20)
        val right = safeInsets.right + dp(20)
        if(params.bottomMargin != bottom || params.rightMargin != right) skipIntro.layoutParams = params.apply { bottomMargin = bottom; rightMargin = right }
    }
    private fun updateLoadingIndicator() {
        val shown = player.isVideo() && player.state.loading
        loadingIndicator.visibility = if(shown) View.VISIBLE else View.GONE
        if(shown) {
            val label = if(player.state.opening) tr(R.string.player_loading_video, "Loading video…") else if(player.state.held) tr(R.string.player_loading_subtitles, "Loading subtitles…") else tr(R.string.player_buffering, "Buffering…")
            loadingLabel.text = label; loadingIndicator.contentDescription = label
        }
    }
    fun windowBrightness() = gestures.brightness()
    fun effectiveBrightness() = gestures.effectiveBrightness()
    fun mediaVolume() = gestures.volume()
    private fun refreshTurn() {
        turn.visibility = if(activity.isInMultiWindowMode) View.GONE else View.VISIBLE
        val target = if(activity.landscape) tr(R.string.player_orientation_portrait, "Portrait") else tr(R.string.player_orientation_landscape, "Landscape")
        turn.contentDescription = tr(R.string.player_rotate_to, "Rotate to %1\$s", target)
    }
    private fun uiScale(): Float {
        val shortDp = minOf(resources.configuration.screenWidthDp, resources.configuration.screenHeightDp)
        return 1f + ((shortDp - 480f) / 200f).coerceIn(0f, 1f) * 0.35f
    }
    private fun applyIconScale() {
        val scale = uiScale()
        for(spec in scaledIcons) {
            val boxDp = ((if(spec.primary) 56 else 48) * scale).toInt()
            val iconDp = (spec.baseIconDp * scale).toInt()
            val pad = dp(((boxDp - iconDp) / 2).coerceAtLeast(8))
            spec.view.setPadding(pad, pad, pad, pad)
            spec.view.minimumWidth = dp(boxDp); spec.view.minimumHeight = dp(boxDp)
            spec.view.layoutParams?.let { lp ->
                val size = dp(boxDp)
                if(lp.width > 0) lp.width = size
                if(lp.height > 0) lp.height = size
                if(spec.primary && lp is LinearLayout.LayoutParams) {
                    val m = dp((12 * scale).toInt())
                    lp.leftMargin = m; lp.rightMargin = m
                }
                spec.view.layoutParams = lp
            }
        }
    }
    fun refreshMetrics() {
        gestures.cancelTouch(); refreshTurn()
        applySafeInsets(safeInsets)
        val scale = uiScale()
        seek.minimumHeight = dp(48)
        seek.layoutParams = seek.layoutParams.apply { height = dp(48) }
        title.textSize = 16f * (1f + (scale - 1f) * 0.5f); time.textSize = 13f * (1f + (scale - 1f) * 0.5f); gestureFeedback.textSize = 20f
        applyIconScale()
        fun visit(view: View) { if(view is Button) { view.textSize = 14f; view.minWidth = dp(64); view.minimumWidth = dp(64); view.minHeight = dp(48); view.minimumHeight = dp(48); view.setPadding(dp(10),0,dp(10),0); view.layoutParams?.takeIf { it.height>0 }?.let { view.layoutParams = it.apply { height = dp(48) } } }; if(view is android.view.ViewGroup) for(index in 0 until view.childCount) visit(view.getChildAt(index)) }
        visit(this)
    }
    fun applySafeInsets(value: EdgeInsets) {
        safeInsets = value
        // Every layout comes through here. Asking for another one without a change would go on for as long as the controls are shown.
        val headerHeight = dp((64 * uiScale()).toInt())+value.top
        if(header.layoutParams.height != headerHeight) header.layoutParams = header.layoutParams.apply { height = headerHeight }
        header.setPadding(value.left+dp(8),value.top+dp(8),value.right+dp(8),dp(8))
        controls.setPadding(value.left+dp(12),dp(8),value.right+dp(12),value.bottom+dp(8))
        (unlock.layoutParams as? LayoutParams)?.let { if(it.leftMargin != value.left+dp(8) || it.topMargin != value.top || it.bottomMargin != value.bottom) unlock.layoutParams = it.apply { leftMargin=value.left+dp(8); topMargin=value.top; bottomMargin=value.bottom } }
        placeSkipIntro()
    }
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if(activity.playbackTouchLocked) {
            if(event.actionMasked == MotionEvent.ACTION_DOWN) unlockingTouch = event.x >= unlock.left && event.x <= unlock.right && event.y >= unlock.top && event.y <= unlock.bottom
            val handled = if(unlockingTouch) super.dispatchTouchEvent(event) else { showUnlock(); true }
            if(event.actionMasked in listOf(MotionEvent.ACTION_UP,MotionEvent.ACTION_CANCEL)) unlockingTouch = false
            return handled
        }
        if(event.actionMasked == MotionEvent.ACTION_DOWN) { touching = true; handler.removeCallbacks(hide) }
        val handled = super.dispatchTouchEvent(event)
        if(event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) { touching = false; scheduleHide(); if(gestureFeedback.visibility==View.VISIBLE) handler.postDelayed(hideFeedback,1000) }
        return handled
    }
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if(activity.playbackTouchLocked) { showUnlock(); return true }
        val edge=dp(24)
        val allowed=event.x>safeInsets.left+edge && event.x<width-safeInsets.right-edge && event.y>safeInsets.top+edge && event.y<height-safeInsets.bottom-edge &&
            (!controlsVisible() || event.y>header.bottom && event.y<controls.top)
        return gestures.touch(event,width,height,allowed)
    }
    override fun performClick(): Boolean { super.performClick();return true }
    private val update = object: Runnable { override fun run() {
        if(!isAttachedToWindow) return
        updateLoadingIndicator()
        refreshIntroSkip()
        gestures.refreshPlayback()
        if(lastPaused != player.state.paused) { lastPaused = player.state.paused; showControls() }
        val duration = player.dispatch("getDuration",JSONArray()) as Long
        val position = player.state.positionMs
        if(!dragging) { seek.max = (duration/1000).toInt().coerceAtLeast(1); seek.progress = (position/1000).toInt() }
        if(!dragging) time.text = "${format(position)} / ${format(duration)}   ${player.state.speed}×"
        pause.setImageResource(if(player.state.paused) R.drawable.ic_player_play else R.drawable.ic_player_pause)
        pause.contentDescription = if(player.state.paused) tr(R.string.player_play, "Play") else tr(R.string.player_pause, "Pause")
        val queue = episodeQueue()
        previous.isEnabled = queue.previousId != null; next.isEnabled = queue.nextId != null; episodes.isEnabled = queue.items.isNotEmpty()
        previous.alpha = if(previous.isEnabled) 1f else .35f; next.alpha = if(next.isEnabled) 1f else .35f; episodes.alpha = if(episodes.isEnabled) 1f else .35f
        if(statsShown && statsTick++ % 3 == 0) { stats.text = player.statsText(); stats.visibility = if(stats.text.isEmpty()) View.GONE else View.VISIBLE }
        handler.postDelayed(this,400)
    } }
    init {
        isClickable = true
        setOnClickListener { if(activity.playbackTouchLocked) showUnlock() else if(controls.visibility == View.VISIBLE) { handler.removeCallbacks(hide); setControlsVisible(false) } else showControls() }
        header = LinearLayout(activity).apply { gravity = Gravity.CENTER_VERTICAL; background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,intArrayOf(0xd0101010.toInt(),0x10101010)) }
        header.addView(iconButton(R.drawable.ic_player_back, tr(R.string.player_back, "Back")) { activity.leavePlayer("player back button") })
        header.addView(title,LinearLayout.LayoutParams(0,LayoutParams.MATCH_PARENT,1f).apply { leftMargin = dp(6); rightMargin = dp(6) })
        header.addView(smallWindow); header.addView(turn); refreshTurn()
        header.addView(iconButton(R.drawable.ic_player_lock, tr(R.string.player_lock, "Lock")) { lockTouch() })
        addView(header,LayoutParams(LayoutParams.MATCH_PARENT,dp(64),Gravity.TOP))
        controls.addView(time); controls.addView(seek,LinearLayout.LayoutParams(-1,dp(48)))
        seek.setOnSeekBarChangeListener(object: SeekBar.OnSeekBarChangeListener {
            override fun onStartTrackingTouch(bar: SeekBar) { gestures.cancelTouch(); dragging = true; handler.removeCallbacks(hide) }
            override fun onStopTrackingTouch(bar: SeekBar) { dragging = false; player.dispatch("seekTo",JSONArray().put(bar.progress*1000L)); scheduleHide() }
            override fun onProgressChanged(bar: SeekBar,progress: Int,fromUser: Boolean) { if(fromUser) time.text = "${format(progress*1000L)} / ${format(bar.max*1000L)}" }
        })
        val transport = LinearLayout(activity).apply { gravity = Gravity.CENTER; setPadding(0,dp(4),0,dp(4)) }
        transport.addView(previous,LinearLayout.LayoutParams(dp(48),dp(48)).apply { rightMargin = dp(8) })
        transport.addView(iconButton(R.drawable.ic_player_replay_10, "−10 s", 28) { skip(-10000) },LinearLayout.LayoutParams(dp(48),dp(48)))
        transport.addView(pause,LinearLayout.LayoutParams(dp(56),dp(56)).apply { leftMargin = dp(12); rightMargin = dp(12) })
        transport.addView(iconButton(R.drawable.ic_player_forward_10, "+10 s", 28) { skip(10000) },LinearLayout.LayoutParams(dp(48),dp(48)))
        transport.addView(next,LinearLayout.LayoutParams(dp(48),dp(48)).apply { leftMargin = dp(8) })
        controls.addView(transport)
        val actions = LinearLayout(activity).apply { gravity = Gravity.CENTER }
        for(action in listOf(episodes,iconButton(R.drawable.ic_player_speed, tr(R.string.player_speed, "Speed")) { speedMenu() },iconButton(R.drawable.ic_player_more, tr(R.string.player_more, "More")) { moreMenu() })) actions.addView(action,LinearLayout.LayoutParams(0,dp(48),1f))
        controls.addView(actions); addView(controls,LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.WRAP_CONTENT,Gravity.BOTTOM))
        addView(loadingIndicator,LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT,Gravity.CENTER))
        addView(gestureFeedback,LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT,Gravity.CENTER))
        messages.addView(danmakuStatus,LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.WRAP_CONTENT))
        messages.addView(notice,LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT).apply { topMargin=dp(8) })
        addView(stats,LayoutParams(LayoutParams.WRAP_CONTENT,LayoutParams.WRAP_CONTENT,Gravity.TOP or Gravity.START).apply { topMargin=dp(76);leftMargin=dp(12) })
        addView(messages,LayoutParams(LayoutParams.MATCH_PARENT,LayoutParams.WRAP_CONTENT,Gravity.TOP).apply { topMargin=dp(76);leftMargin=dp(16);rightMargin=dp(16) })
        addView(skipIntro,LayoutParams(LayoutParams.WRAP_CONTENT,dp(48),Gravity.BOTTOM or Gravity.END))
        // The controls' height is known after their layout; the button sits above them.
        controls.addOnLayoutChangeListener { _,_,_,_,_,_,_,_,_ -> if(skipIntro.visibility == View.VISIBLE) post { placeSkipIntro() } }
        addView(unlock,LayoutParams(LayoutParams.WRAP_CONTENT,dp(48),Gravity.START or Gravity.CENTER_VERTICAL).apply { leftMargin=dp(8) })
        setControlsVisible(!activity.playbackTouchLocked)
        showUnlock()
        applySafeInsets(safeInsets)
    }
    fun hasNextEpisode() = episodeQueue().nextId != null
    fun skip(delta: Long) { val duration = player.dispatch("getDuration",JSONArray()) as Long; player.dispatch("seekTo",JSONArray().put((player.state.positionMs+delta).coerceIn(0,duration.coerceAtLeast(0)))) }
    // The player's menus, newest last: the small window would show one that is open.
    private val menus = mutableListOf<AlertDialog>()
    private fun AlertDialog.Builder.open() { if(visibility != View.VISIBLE) return; menus.removeAll { !it.isShowing }; menus += show() }
    fun closeMenus() { menus.forEach { it.dismiss() }; menus.clear() }
    private fun speedMenu() { val values = doubleArrayOf(.5,.75,1.0,1.25,1.5,1.75,2.0,2.5,3.0,4.0); AlertDialog.Builder(activity).setTitle(tr(R.string.player_playback_speed, "Playback speed")).setSingleChoiceItems(values.map { "$it×" }.toTypedArray(),values.indexOfFirst { kotlin.math.abs(it-player.state.speed)<.01 }) { dialog,index -> player.dispatch("setPlaybackRate",JSONArray().put(values[index]*1000)); dialog.dismiss() }.open() }
    private fun moreMenu() {
        AlertDialog.Builder(activity).setTitle(tr(R.string.player_playback, "Play")).setItems(arrayOf(tr(R.string.player_audio_track, "Audio track"),tr(R.string.player_subtitles, "Subtitles"),tr(R.string.player_subtitle_offset, "Subtitle offset"),tr(R.string.player_quality, "Quality"),tr(R.string.player_settings, "Player settings"),tr(R.string.player_gestures, "Gestures"),if(statsShown) tr(R.string.player_hide_stats, "Hide statistics") else tr(R.string.player_stats, "Statistics"))) { _,index -> when(index) {
            0 -> tracks("audio"); 1 -> tracks("sub"); 2 -> subtitleOffset()
            3 -> { val rates = longArrayOf(0,4000000,8000000,15000000,25000000,40000000); AlertDialog.Builder(activity).setTitle(tr(R.string.player_playback_quality, "Playback quality")).setItems(arrayOf(tr(R.string.player_quality_auto, "Auto"),"4 Mbps","8 Mbps","15 Mbps","25 Mbps","40 Mbps")) { _,choice -> activity.bitrate(rates[choice]) }.open() }
            4 -> { player.dispatch("pause",JSONArray()); activity.showWebSettings() }
            5 -> gestures.showTutorial()
            6 -> { statsShown = !statsShown; statsTick = 0; if(!statsShown) stats.visibility = View.GONE }
        } }.open()
    }
    private fun episodeQueue() = EpisodeQueue.from(player.dispatch("getWebPlaylist",JSONArray()) as JSONArray,player.dispatch("getCurrentWebPlaylistItemId",JSONArray()) as String)
    private fun episodeMenu() {
        val queue = episodeQueue()
        if(queue.items.isEmpty()) { activity.notify(tr(R.string.player_queue_no_episodes, "The playback queue has no episodes")); return }
        menuOpen = true; handler.removeCallbacks(hide)
        AlertDialog.Builder(activity).setTitle(tr(R.string.player_episodes, "Episodes")).setSingleChoiceItems(queue.items.map { it.label }.toTypedArray(),queue.currentIndex) { dialog,index ->
            if(queue.items[index].id != episodeQueue().items.getOrNull(episodeQueue().currentIndex)?.id) activity.selectPlaylistItem(queue.items[index].id)
            dialog.dismiss()
        }.setNegativeButton(tr(R.string.action_cancel, "Cancel"),null).create().apply { setOnDismissListener { menuOpen=false; scheduleHide() }; menus += this; show() }
    }
    private fun dp(value: Int) = (value*resources.displayMetrics.density).toInt()
    fun applyAccent(value: String?) {
        accent = PlayerAccent.of(value)
        val tint = ColorStateList.valueOf(accent)
        seek.progressTintList = tint; seek.thumbTintList = tint; spinner.indeterminateTintList = tint
        skipOutline.setStroke(dp(1),accent)
        accentButtons.forEach { it.setColor((accent and 0x00FFFFFF) or 0x33000000) }
        ripples.forEach { it.setColor(ColorStateList.valueOf(PlayerAccent.ripple(accent))) }
    }
    private fun iconButton(resId: Int, label: String, iconDp: Int = 24, primary: Boolean = false, action: () -> Unit) = ImageButton(activity).apply {
        setImageResource(resId)
        contentDescription = label
        imageTintList = ColorStateList.valueOf(0xFFF4F6FA.toInt())
        scaleType = ImageView.ScaleType.FIT_CENTER
        val scale = uiScale()
        val boxDp = ((if(primary) 56 else 48) * scale).toInt()
        val pad = dp(((boxDp - (iconDp * scale).toInt()) / 2).coerceAtLeast(8))
        setPadding(pad, pad, pad, pad)
        minimumWidth = dp(boxDp); minimumHeight = dp(boxDp)
        scaledIcons += IconSpec(this, iconDp, primary)
        val shape = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if(primary) ((accent and 0x00FFFFFF) or 0x33000000) else 0x00000000)
        }
        if(primary) accentButtons += shape
        background = RippleDrawable(ColorStateList.valueOf(PlayerAccent.ripple(accent)), shape, null).also { ripples += it }
        setOnClickListener { runCatching(action).onFailure { activity.notify(it.message ?: tr(R.string.error_action_failed, "Action failed")) } }
    }
    private fun button(label: String,action: () -> Unit) = Button(activity).apply {
        text = label; textSize = 14f; isAllCaps = false; setSingleLine(); setTextColor(0xFFF4F6FA.toInt()); minWidth = dp(64); minimumWidth = dp(64); minHeight = dp(48); minimumHeight = dp(48); setPadding(dp(10),0,dp(10),0)
        val shape = GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(0x18181818) }
        background = RippleDrawable(ColorStateList.valueOf(PlayerAccent.ripple(accent)),shape,null).also { ripples += it }
        setOnClickListener { runCatching(action).onFailure { activity.notify(it.message ?: tr(R.string.error_action_failed, "Action failed")) } }
    }
    fun diagnostics(x: Int,y: Int): JSONObject {
        fun rect(view: View): JSONObject { val r = Rect(); view.getDrawingRect(r); offsetDescendantRectToMyCoords(view,r); r.offset(x,y); return JSONObject().put("left",r.left).put("top",r.top).put("right",r.right).put("bottom",r.bottom).put("width",r.width()).put("height",r.height()) }
        val buttons = JSONArray()
        fun visit(view: View) {
            if(view is Button && view.isShown) buttons.put(rect(view).put("label",view.text))
            else if(view is ImageButton && view.isShown) buttons.put(rect(view).put("label",view.contentDescription ?: ""))
            if(view is android.view.ViewGroup) for(i in 0 until view.childCount) visit(view.getChildAt(i))
        }
        visit(this)
        return JSONObject().put("header",rect(header)).put("bottom",rect(controls)).put("seek",rect(seek)).put("buttons",buttons).put("dragging",dragging).put("time",time.text).put("gesture",if(gestureFeedback.isShown) gestureFeedback.text else "").put("touchLocked",activity.playbackTouchLocked)
            .put("loading",loadingIndicator.isShown).put("opening",player.state.opening).put("speed",player.state.speed).put("temporarySpeed",player.temporarySpeedActive)
            .put("loadingLabel",if(loadingIndicator.isShown) loadingLabel.text.toString() else "").put("notice",if(notice.isShown) notice.text.toString() else "")
            .put("introSkip",if(skipIntro.isShown) rect(skipIntro) else JSONObject.NULL)
    }
    fun setTitle(value: String) { title.text = value }
    private fun tracks(type: String) {
        if(type == "audio") {
            // The website's list: a transcoded stream itself carries only the chosen track.
            val streams = player.dispatch("getAudioStreams",JSONArray()) as JSONArray
            if(streams.length() > 0) {
                val labels = (0 until streams.length()).map { streams.getJSONObject(it).optString("title",tr(R.string.player_audio_track, "Audio track")) }.toTypedArray()
                AlertDialog.Builder(activity).setTitle(tr(R.string.player_audio_track, "Audio track")).setItems(labels) { _,index -> activity.audio(streams.getJSONObject(index).getInt("index")) }.open()
                return
            }
        }
        if(type == "sub") {
            val streams = player.dispatch("getSubtitleStreams",JSONArray()) as JSONArray
            if(streams.length() > 0) {
                val labels = arrayOf(tr(R.string.player_subtitles_off, "Subtitles off")) + (0 until streams.length()).map { streams.getJSONObject(it).optString("title",tr(R.string.player_subtitles, "Subtitles")) }.toTypedArray()
                AlertDialog.Builder(activity).setTitle(tr(R.string.player_subtitles, "Subtitles")).setItems(labels) { _,index -> activity.subtitle(if(index == 0) -1 else streams.getJSONObject(index-1).getInt("index")) }.open()
                return
            }
        }
        val raw = player.tracks(); val tracks = (0 until raw.length()).map { raw.getJSONObject(it) }.filter { it.optString("type") == type }
        val labels = tracks.map { "${it.optString("title",if(type == "audio") tr(R.string.player_audio_track, "Audio track") else tr(R.string.player_subtitles, "Subtitles"))} · ${it.optString("lang",tr(R.string.player_unknown_language, "Unknown language"))} #${it.optInt("id")}" }.toMutableList()
        if(type == "sub") labels.add(0,tr(R.string.player_subtitles_off, "Subtitles off"))
        if(labels.isEmpty()) { activity.notify(tr(R.string.player_no_audio_track, "No audio track available")); return }
        AlertDialog.Builder(activity).setTitle(if(type == "audio") tr(R.string.player_audio_track, "Audio track") else tr(R.string.player_subtitles, "Subtitles")).setItems(labels.toTypedArray()) { _,index ->
            val id = if(type == "sub" && index == 0) -1 else tracks[index-if(type == "sub") 1 else 0].getInt("id")
            player.dispatch(if(type == "audio") "setAudioStream" else "setSubtitleStream",JSONArray().put(id))
        }.open()
    }
    private fun subtitleOffset() {
        val info = player.dispatch("mpvDiagnostics",JSONArray()) as org.json.JSONObject
        val input = EditText(activity).apply { inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL or android.text.InputType.TYPE_NUMBER_FLAG_SIGNED; setText(info.optDouble("subtitleDelay").toString()) }
        AlertDialog.Builder(activity).setTitle(tr(R.string.player_subtitle_offset_title, "Subtitle offset (seconds, positive = later)")).setView(input).setPositiveButton(tr(R.string.action_save, "Save")) { _,_ ->
            val seconds = input.text.toString().toDoubleOrNull()
            if(seconds != null && seconds.isFinite() && seconds in -600.0..600.0) player.dispatch("setSubtitleDelay",JSONArray().put(seconds*1000)) else activity.notify(tr(R.string.player_subtitle_offset_range_error, "Please enter a value from -600 to 600 seconds"))
        }.setNeutralButton(tr(R.string.action_reset, "Reset")) { _,_ -> player.dispatch("setSubtitleDelay",JSONArray().put(0)) }.setNegativeButton(tr(R.string.action_cancel, "Cancel"),null).open()
    }
    override fun onAttachedToWindow() { super.onAttachedToWindow(); applyIconScale(); handler.post(update) }
    override fun onWindowFocusChanged(hasWindowFocus: Boolean) { super.onWindowFocusChanged(hasWindowFocus); menuOpen = !hasWindowFocus; if(hasWindowFocus && visibility == View.VISIBLE) showControls() else { cancelGesture(); handler.removeCallbacks(hide) } }
    override fun onDetachedFromWindow() { handler.removeCallbacks(update); handler.removeCallbacks(hide);handler.removeCallbacks(hideFeedback);handler.removeCallbacks(hideDanmakuStatus);handler.removeCallbacks(hideNotice);gestures.suspend(); super.onDetachedFromWindow() }
    private fun format(ms: Long): String { val seconds = ms/1000; return "%d:%02d".format(seconds/60,seconds%60) }
}
