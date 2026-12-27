package io.github.roestzwiebler.purefin

import kotlin.math.abs
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.PictureInPictureUiState
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.database.ContentObserver
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.util.Rational
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebView
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.lifecycle.lifecycleScope
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

class MainActivity: ComponentActivity(),DisplayManager.DisplayListener {
    private val model: ClientModel by viewModels()
    lateinit var webHost: WebHost; private set
    private lateinit var bridge: BridgeDispatcher
    private lateinit var root: FrameLayout
    private lateinit var video: FrameLayout
    private lateinit var surface: MpvSurface
    private lateinit var controls: VideoControls
    private lateinit var subtitles: SubtitleOverlay
    private lateinit var range: TextView
    private lateinit var progress: ProgressBar
    private var webFileCallback: ValueCallback<Array<Uri>>? = null
    private var serverAddressDialog: android.app.AlertDialog? = null
    private var hinge = JSONObject()
    private var currentInsets: WindowInsets? = null
    private var currentPane = Pane(0,0,0,0)
    private var safeContent = Pane(0,0,0,0)
    var fullscreen = false; private set
    private var beforePlaybackFullscreen: Boolean? = null
    var playbackTouchLocked: Boolean
        get() = model.playbackTouchLocked
        set(value) { model.playbackTouchLocked = value }
    private val rotationObserver = object: ContentObserver(android.os.Handler(android.os.Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) { syncSystemRotation() }
    }
    private val rotationHandler = android.os.Handler(android.os.Looper.getMainLooper())
    // A theme song can start right after a video: music leaves the screen to the system.
    private val videoPlaying get() = model.player.state.active && model.player.isVideo()
    private val showSurface = Runnable { surface.visibility = View.VISIBLE }
    private val releaseOrientation = Runnable { if(!videoPlaying) { model.orientation.end(); syncSystemRotation() } }
    val smallWindowSupported by lazy { packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE) }
    /** The player is a small window, from the moment the system starts shrinking it. */
    private var small = false
    private data class SmallParams(val aspect: PlaybackContract.Size,val hint: Rect?,val automatic: Boolean,val paused: Boolean)
    private var smallParams: SmallParams? = null
    private var rotationScreen: PlaybackContract.Size? = null
    private var screenSettling = false
    private val screenSettled = Runnable { screenSettling = false; syncSystemRotation() }
    private var webDensity = 0f
    private var remeasures = 0
    // WebView takes over a new display density a moment later, but keeps the page width it worked out with the
    // old one until its own size changes. One pixel less does that; the layout pass then restores the full size.
    private val remeasureWeb = object: Runnable { override fun run() {
        if(!::webHost.isInitialized || isDestroyed) return
        if(small) { webDensity = 0f; return } // Measured again on the way back to the full screen.
        val web = webHost.view
        web.evaluateJavascript("document.documentElement?.clientWidth") { answer ->
            val page = answer?.toDoubleOrNull() ?: return@evaluateJavascript
            if(small || isDestroyed || abs(page*webDensity-web.width) <= 2*webDensity) return@evaluateJavascript
            val old = web.layoutParams as FrameLayout.LayoutParams
            web.layoutParams = FrameLayout.LayoutParams(old.width,web.height-1).apply { leftMargin = old.leftMargin; topMargin = old.topMargin }
            if(++remeasures < REMEASURE_TRIES) { rotationHandler.removeCallbacks(this); rotationHandler.postDelayed(this,REMEASURE_MS) }
        }
    } }
    private val releaseSurface = Runnable { if(!small) surface.frozen = null }
    // The last episode ended, or the next one did not come: the small window closes instead of showing the page.
    private val closeSmallWindow = Runnable { if(small && !videoPlaying) { video.visibility = View.GONE; moveTaskToBack(true) } }
    private val smallWindowActions = object: BroadcastReceiver() { override fun onReceive(context: Context,intent: Intent) {
        if(videoPlaying) when(intent.action) {
            SMALL_BACK -> controls.skip(-10000)
            SMALL_FORWARD -> controls.skip(10000)
            SMALL_PAUSE -> model.player.dispatch(if(model.player.state.paused) "play" else "pause",JSONArray())
        }
    } }
    private val webFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uris = result.data?.let { data -> data.clipData?.let { clip -> Array(clip.itemCount) { clip.getItemAt(it).uri } } ?: data.data?.let { arrayOf(it) } }
        webFileCallback?.onReceiveValue(uris); webFileCallback = null
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        KinoLang.init(this)
        super.onCreate(savedInstanceState)
        if(!videoPlaying) model.orientation.end()
        syncSystemRotation()
        contentResolver.registerContentObserver(Settings.System.getUriFor(Settings.System.ACCELEROMETER_ROTATION),false,rotationObserver)
        val smallWindowFilter = IntentFilter().apply { addAction(SMALL_BACK); addAction(SMALL_PAUSE); addAction(SMALL_FORWARD) }
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(smallWindowActions, smallWindowFilter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(smallWindowActions, smallWindowFilter)
        }
        window.setDecorFitsSystemWindows(false)
        if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            @Suppress("DEPRECATION")
            window.statusBarColor = Color.TRANSPARENT
            @Suppress("DEPRECATION")
            window.navigationBarColor = Color.TRANSPARENT
        }
        window.attributes = window.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS }
        window.isNavigationBarContrastEnforced = false
        try {
            root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }; setContentView(root)
            val web = WebView(this); root.addView(web,FrameLayout.LayoutParams(-1,-1))
            video = FrameLayout(this).apply { setBackgroundColor(Color.BLACK); visibility = View.GONE; setOnHoverListener { _, _ -> true } }
            surface = MpvSurface(this,model.player); video.addView(surface,FrameLayout.LayoutParams(-1,-1,Gravity.CENTER))
            subtitles = SubtitleOverlay(this,model.settings); video.addView(subtitles,FrameLayout.LayoutParams(-1,-1))
            model.player.subtitleText = { text -> subtitles.text = text }
            range = TextView(this).apply {
                setTextColor(Color.WHITE); textSize = 13f; fontFeatureSettings = "tnum"; visibility = View.GONE
                val density = resources.displayMetrics.density; setPadding((14*density).toInt(),(10*density).toInt(),(14*density).toInt(),(10*density).toInt())
                background = GradientDrawable().apply { setColor(Color.argb(158,0,0,0)); cornerRadius = 12*density }
            }
            video.addView(range,FrameLayout.LayoutParams(-2,-2,Gravity.TOP or Gravity.START))
            var videoAspect = 0.0
            val hideRange = Runnable { range.animate().alpha(0f).setDuration(400).withEndAction { range.visibility = View.GONE } }
            model.player.dynamicRange = dynamicRange@ { text ->
                if(small) return@dynamicRange
                // Like the iPad: top left, clear of the top bar, inside the picture when it is letterboxed.
                val density = resources.displayMetrics.density; val box = PlaybackContract.fit(video.width,video.height,videoAspect)
                range.layoutParams = (range.layoutParams as FrameLayout.LayoutParams).apply {
                    leftMargin = ((video.width - box.width)/2 + 24*density).toInt(); topMargin = maxOf(124*density,(video.height - box.height)/2 + 16*density).toInt()
                }
                range.text = text; range.removeCallbacks(hideRange); range.animate().cancel(); range.alpha = 1f; range.visibility = View.VISIBLE
                range.postDelayed(hideRange,4000)
            }
            model.player.displayHdr = { display?.isHdr == true }
            model.player.displayRefresh = { display?.refreshRate ?: 0f }
            model.player.frameRateHint = { fps -> runCatching {
                val target = surface.holder.surface
                if(target.isValid) target.setFrameRate(if(fps in 1.0..240.0) fps.toFloat() else 0f,android.view.Surface.FRAME_RATE_COMPATIBILITY_FIXED_SOURCE,android.view.Surface.CHANGE_FRAME_RATE_ONLY_IF_SEAMLESS)
            } }
            model.player.videoLayout = { aspect,embedded -> surface.aspect = if(embedded) aspect else 0.0; subtitles.aspect = aspect; videoAspect = aspect; updateSmallWindow() }
            controls = VideoControls(this,model.player); controls.applyAccent(runCatching { model.settings.string("appearance","accent") }.getOrNull()); video.addView(controls,FrameLayout.LayoutParams(-1,-1)); root.addView(video,FrameLayout.LayoutParams(-1,-1))
            progress = ProgressBar(this).apply { visibility = View.GONE }; root.addView(progress,FrameLayout.LayoutParams(64,64,Gravity.CENTER))
            bridge = BridgeDispatcher(this,model.settings,model.player); webHost = WebHost(this,web,model.settings,bridge); webHost.applySettings(); webDensity = resources.displayMetrics.density
            setFullscreen(false)
            model.player.signal = { name,args -> bridge.emit("player",name,args) }
            model.player.message = { text -> notify(text) }
            model.player.notice = { text,ms -> controls.showNotice(text,ms) }
            model.player.introSkipChanged = { controls.refreshIntroSkip() }
            model.player.pictureShape = { portrait -> model.orientation.picture(portrait); syncSystemRotation() }
            model.player.smallWindowChanged = { updateSmallWindow() }
            model.player.visible = { shown ->
                rotationHandler.removeCallbacks(closeSmallWindow)
                if(shown) { rotationHandler.removeCallbacks(releaseOrientation); model.orientation.begin(); syncSystemRotation(); awaitTurn() }
                else if(!videoPlaying) releaseOrientationSoon()
                // A small window stays black until the next episode; the page behind it is no use at that size.
                val waiting = !shown && small && !videoPlaying
                if(waiting) rotationHandler.postDelayed(closeSmallWindow,if(controls.hasNextEpisode()) NEXT_IN_SMALL_WINDOW_MS else NEXT_VIDEO_MS)
                video.visibility = if(shown || waiting) View.VISIBLE else View.GONE
                setPlaybackScreenAwake(shown); setFullscreen(shown); updateSmallWindow()
                if(shown) controls.showControls()
                if(!shown) { controls.playbackHidden(); range.removeCallbacks(hideRange); range.visibility = View.GONE }
                if(!shown && !model.player.state.active) { beforePlaybackFullscreen = null; controls.unlockTouch() }
            }
            model.player.itemChanged = { item ->
                val episode = if(item.has("IndexNumber")) "S${item.optInt("ParentIndexNumber",1)} E${item.optInt("IndexNumber")}" else ""
                controls.setTitle(listOf(item.optString("SeriesName"),episode,item.optString("Name")).filter { it.isNotBlank() }.joinToString(" · "))
                controls.closeMenus(); controls.showControls()
                controls.playbackStarted()
            }
            model.settings.changed = { section,values -> bridge.emit("settings","sectionValueUpdate",JSONArray().put(section).put(values)); runOnUiThread {
                if(section == "appearance") { controls.applyAccent(runCatching { model.settings.string("appearance","accent") }.getOrNull()); return@runOnUiThread }
                model.player.applySettings(); updateSmallWindow(); subtitles.invalidate(); if(section == "main") webHost.applySettings() } }
            root.setOnApplyWindowInsetsListener { _,insets -> currentInsets = insets; updateWindowMetrics(); insets }
            root.addOnLayoutChangeListener { _,_,_,_,_,_,_,_,_ -> updateWindowMetrics(); thawSurface(); if(!small) updateSmallWindow() }
            lifecycleScope.launch { WindowInfoTracker.getOrCreate(this@MainActivity).windowLayoutInfo(this@MainActivity).collect { info ->
                val fold = info.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull { it.isSeparating }
                hinge = if(fold == null) JSONObject() else JSONObject().put("left",fold.bounds.left).put("top",fold.bounds.top).put("right",fold.bounds.right).put("bottom",fold.bounds.bottom)
                updateWindowMetrics()
            } }
            getSystemService(DisplayManager::class.java).registerDisplayListener(this,android.os.Handler(mainLooper))
            onBackPressedDispatcher.addCallback(this,object: OnBackPressedCallback(true) { override fun handleOnBackPressed() {
                if(video.visibility == View.VISIBLE && playbackTouchLocked) { controls.showUnlock(); return }
                if(video.visibility == View.VISIBLE) leavePlayer("system back")
                else if(videoPlaying) {
                    // Also cancel a pending settings mount or reset before another player visit.
                    web.evaluateJavascript("window.tigerestClosePlayerSettings?.()",null)
                    restorePlayerView()
                }
                else if(webHost.rollbackSelection(false)) return
                else web.evaluateJavascript("Boolean(window.tigerestServerSelectionBack?.() || window.tigerestClientMenuBack?.())") { handled ->
                    if(handled != "true") { if(web.canGoBack()) web.goBack() else finish() }
                }
            } })
            if(BuildConfig.DEBUG && intent.hasExtra("url")) { val url = intent.getStringExtra("url")!!; model.settings.set("main","userWebClient",url); webHost.open(url) }
            else if(savedInstanceState != null) { webHost.restore(savedInstanceState) }
            else webHost.openSaved()
            if(model.player.state.active && model.player.isVideo()) {
                video.visibility = View.VISIBLE; setPlaybackScreenAwake(true); setFullscreen(true)
                val item = model.player.currentItem()
                val episode = if(item.has("IndexNumber")) "S${item.optInt("ParentIndexNumber",1)} E${item.optInt("IndexNumber")}" else ""
                controls.setTitle(listOf(item.optString("SeriesName"),episode,item.optString("Name")).filter { it.isNotBlank() }.joinToString(" · "))
                controls.showControls()
            }
            // The system recreates the activity inside a small window, too, when the font size changes.
            if(isInPictureInPictureMode) shrink()
        } catch(error: Exception) {
            DiagnosticsLog.app.record("error","Activity initialization failed: ${error.javaClass.simpleName}")
            setContentView(TextView(this).apply { setTextColor(Color.WHITE); setBackgroundColor(Color.rgb(16,16,16)); textSize = 18f; gravity = Gravity.CENTER; text = tr(R.string.error_app_start_failed, "The app could not start\n%1\$s", error.message.orEmpty()) })
            android.util.Log.e("TigerestAndroid","Initialization failed",error)
        }
    }
    // Emby asks "are you still watching" once its page has had no input for hours, and stops a minute later. The
    // native player covers that question and takes every touch and key itself, so the page is told of them.
    // "unknown" is what the web players of Emby and Jellyfin send themselves for any input.
    override fun onUserInteraction() {
        super.onUserInteraction()
        val now = android.os.SystemClock.elapsedRealtime()
        if(!::bridge.isInitialized || !::video.isInitialized || !model.player.state.active || video.visibility != View.VISIBLE || now-pageToldOfInput < 60000) return
        pageToldOfInput = now
        input("unknown")
    }
    private var pageToldOfInput = -60000L
    fun input(action: String) { bridge.emit("input","hostInput",JSONArray().put(JSONArray().put(action))) }
    fun selectPlaylistItem(id: String) { bridge.emit("input","playlistItemRequested",JSONArray().put(id)) }
    fun bitrate(value: Long) { bridge.emit("player","streamingBitrateRequested",JSONArray().put(value)) }
    fun audio(index: Int) { bridge.emit("player","audioStreamRequested",JSONArray().put(index)) }
    fun subtitle(index: Int) { bridge.emit("player","subtitleStreamRequested",JSONArray().put(index)) }
    private fun bounds(value: Pane) = JSONObject().put("left",value.left).put("top",value.top).put("right",value.right).put("bottom",value.bottom)
    fun diagnostics(): JSONObject = JSONObject().put("platform","Android").put("version",android.os.Build.VERSION.RELEASE).put("sdk",android.os.Build.VERSION.SDK_INT).put("width",root.width).put("height",root.height).put("density",resources.displayMetrics.density).put("paused",model.player.state.paused).put("active",model.player.state.active).put("videoVisible",video.visibility == View.VISIBLE).put("controlsVisible",controls.controlsVisible()).put("refreshRate",display?.refreshRate ?: 60f)
        .put("windowBrightness",controls.windowBrightness()).put("effectiveBrightness",controls.effectiveBrightness()).put("mediaVolume",controls.mediaVolume())
        .put("fullscreen",fullscreen).put("pane",bounds(currentPane)).put("safeContent",bounds(safeContent)).put("videoBounds",bounds(Pane(video.left,video.top,video.right,video.bottom))).put("controls",controls.diagnostics(video.left,video.top))
        .put("smallWindow",JSONObject().put("supported",smallWindowSupported).put("active",small).put("automatic",smallParams?.automatic == true).put("aspect",smallParams?.aspect?.let { "${it.width}:${it.height}" } ?: JSONObject.NULL).put("surface",bounds(Pane(surface.left,surface.top,surface.right,surface.bottom))).put("hint",smallParams?.hint?.let { bounds(Pane(it.left,it.top,it.right,it.bottom)) } ?: JSONObject.NULL))
        .put("requestedOrientation",requestedOrientation).put("displayRotation",display?.rotation ?: 0).put("automaticRotation",Settings.System.getInt(contentResolver,Settings.System.ACCELEROMETER_ROTATION,1) != 0)
    fun loading(active: Boolean) { if(::progress.isInitialized) progress.visibility = if(active) View.VISIBLE else View.GONE }
    fun webError(message: String) { loading(false); notify(message) }
    fun notify(message: String) { if(!isFinishing) Toast.makeText(this,message,Toast.LENGTH_LONG).show() }
    fun openExternal(url: String) { runCatching { startActivity(Intent(Intent.ACTION_VIEW,Uri.parse(url))) }.onFailure { notify(tr(R.string.error_no_browser, "No browser available to open the link")) } }
    fun chooseWebFile(callback: ValueCallback<Array<Uri>>,intent: Intent) { webFileCallback?.onReceiveValue(null); webFileCallback = callback; webFile.launch(intent) }
    fun editServerAddress(initial: String, complete: (String?) -> Unit) {
        serverAddressDialog?.dismiss()
        val editor = EditText(this).apply {
            setSingleLine(true)
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = android.view.inputmethod.EditorInfo.IME_ACTION_DONE
            hint = "https://example.org:8920/jellyfin/"
            setText(initial); setSelection(text.length)
        }
        val padding = (20 * resources.displayMetrics.density).toInt()
        val content = FrameLayout(this).apply { setPadding(padding,0,padding,0); addView(editor,FrameLayout.LayoutParams(-1,-2)) }
        var accepted = false
        val dialog = android.app.AlertDialog.Builder(this)
            .setTitle(tr(R.string.dialog_server_address, "Server address")).setView(content)
            .setPositiveButton(tr(R.string.action_apply, "Apply")) { _,_ -> accepted = true }
            .setNegativeButton(tr(R.string.action_cancel, "Cancel"),null).create()
        dialog.setOnDismissListener {
            if(serverAddressDialog === dialog) serverAddressDialog = null
            complete(if(accepted) editor.text.toString() else null)
        }
        editor.setOnEditorActionListener { _,action,_ ->
            if(action == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) { accepted = true; dialog.dismiss(); true } else false
        }
        serverAddressDialog = dialog
        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE or WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        dialog.show(); editor.requestFocus()
    }
    private fun restorePlayerView() {
        video.visibility = View.VISIBLE
        setPlaybackScreenAwake(true)
        setFullscreen(true)
        controls.showControls()
    }
    fun showWebSettings(section: String = "video") {
        video.visibility = View.GONE
        controls.playbackHidden()
        setFullscreen(false)
        // The web session handles Done, asynchronous mount failures and refreshes.
        // If the page isn't ready to accept a session, keep playback accessible.
        webHost.view.evaluateJavascript("Boolean(window.tigerestOpenPlayerSettings?.(${JSONObject.quote(section)}))") { accepted ->
            if(accepted != "true" && videoPlaying && video.visibility != View.VISIBLE) restorePlayerView()
        }
    }
    fun setPlaybackScreenAwake(active: Boolean) { if(active) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    fun beginPlaybackSession() { if(beforePlaybackFullscreen == null) beforePlaybackFullscreen = false; setPlaybackScreenAwake(true); setFullscreen(true) }
    fun endPlaybackSession() { beforePlaybackFullscreen?.let { setFullscreen(it) }; beforePlaybackFullscreen = null; setPlaybackScreenAwake(false); if(::controls.isInitialized) controls.unlockTouch() }
    /** The viewer leaves the player: the screen turns back at once. */
    fun leavePlayer(source: String) {
        model.player.dispatch("stop",JSONArray(),source); endPlaybackSession()
        rotationHandler.removeCallbacks(releaseOrientation); releaseOrientation.run()
    }
    // Between two episodes the page stops one and then asks the server for the next: the screen waits for it instead of turning twice.
    private fun releaseOrientationSoon() { rotationHandler.removeCallbacks(releaseOrientation); rotationHandler.postDelayed(releaseOrientation,NEXT_VIDEO_MS) }
    // The surface, and with it the load (VideoSurfaceGate), waits until the screen has turned: a surface that changes its size
    // right after the start would rebuild the output and the decoder.
    private fun awaitTurn() {
        rotationHandler.removeCallbacks(showSurface)
        if(video.visibility == View.VISIBLE || isInMultiWindowMode || turned()) { showSurface.run(); return }
        surface.visibility = View.GONE; rotationHandler.postDelayed(showSurface,TURN_MS)
    }
    private fun turned() = model.orientation.requested(resources.configuration.smallestScreenWidthDp)?.let { (it == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE) == landscape } ?: true
    val landscape get() = resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    /** The player's rotate button. Split screen and floating windows do not turn. */
    fun turnPlayback() { model.orientation.turn(!landscape); syncSystemRotation() }
    /** The player's small window button. */
    fun startSystemDownload(url: String, suggestedName: String?, contentDisposition: String? = null, mimeType: String? = null, userAgent: String? = null): Boolean {
        val uri = runCatching { android.net.Uri.parse(url) }.getOrNull() ?: return false
        if(uri.scheme !in listOf("http","https")) return false
        val rawName = suggestedName?.trim()?.takeIf { it.isNotEmpty() }
            ?: android.webkit.URLUtil.guessFileName(url,contentDisposition,mimeType)
        val safeName = rawName.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"),"_").trim().ifEmpty { "download" }
        val request = android.app.DownloadManager.Request(uri)
            .setTitle(safeName)
            .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS,"PureFin/$safeName")
        val cookies = android.webkit.CookieManager.getInstance().getCookie(url)
        if(!cookies.isNullOrBlank()) request.addRequestHeader("Cookie",cookies)
        val ua = userAgent?.takeIf { it.isNotBlank() } ?: if(::webHost.isInitialized) webHost.view.settings.userAgentString else ""
        if(ua.isNotBlank()) request.addRequestHeader("User-Agent",ua)
        if(!mimeType.isNullOrBlank()) request.setMimeType(mimeType)
        val dm = getSystemService(android.app.DownloadManager::class.java)
        return runCatching { dm.enqueue(request); notify(tr(R.string.download_started, "Download started: %1\$s", safeName)); true }
            .onFailure { DiagnosticsLog.app.record("error","DownloadManager enqueue failed: ${it.javaClass.simpleName}"); notify(tr(R.string.download_failed, "Could not start download")) }
            .getOrDefault(false)
    }
    fun enterSmallWindow() {
        updateSmallWindow()
        if(!enterPictureInPictureMode(smallWindowParams(smallParams ?: return))) notify(tr(R.string.pip_not_allowed, "Android is not allowing picture-in-picture for this app right now. Please allow “Picture-in-picture” under Settings → Apps → PureFin"))
    }
    // What the system needs to know beforehand: it shrinks the app by itself when the viewer leaves during a video.
    private fun updateSmallWindow() {
        if(!smallWindowSupported || isDestroyed) return
        val playing = videoPlaying && !model.player.state.paused
        // On HDR output the surface itself has the picture's shape (MpvSurface.aspect) and is never rebuilt: it just follows the window.
        val hdr = surface.aspect > 0
        val picture = if(!videoPlaying) null else if(hdr) PlaybackContract.Size((surface.aspect*1000).toInt(),1000) else model.player.picture()
        if(small) {
            setPlaybackScreenAwake(playing)
            surface.frozen = if(hdr) null else surface.frozen?.let { if(picture == null) it else it.copy(picture = picture) }
        }
        // The picture on the full screen: the system shrinks exactly this, and grows back into it.
        val hint = if(small) smallParams?.hint else if(picture == null || video.visibility != View.VISIBLE) null else {
            val width = if(hdr) surface.width else picture.width; val height = if(hdr) surface.height else picture.height
            val left = video.left+surface.left+(surface.width-width)/2; val top = video.top+surface.top+(surface.height-height)/2
            Rect(left,top,left+width,top+height)
        }
        // Until the next episode has a picture the window keeps its shape.
        val shape = picture?.let(SmallWindow::aspect) ?: smallParams?.aspect ?: PlaybackContract.Size(16,9)
        val next = SmallParams(shape,hint,playing && video.visibility == View.VISIBLE && model.settings.bool("video","autoPictureInPicture"),!playing)
        if(next != smallParams) { smallParams = next; setPictureInPictureParams(smallWindowParams(next)) }
    }
    private fun smallWindowParams(value: SmallParams): PictureInPictureParams {
        fun action(name: String,icon: Int,title: String) = RemoteAction(Icon.createWithResource(this,icon),title,title,PendingIntent.getBroadcast(this,0,Intent(name).setPackage(packageName),PendingIntent.FLAG_IMMUTABLE))
        return PictureInPictureParams.Builder().setAspectRatio(Rational(value.aspect.width,value.aspect.height)).setSourceRectHint(value.hint).setAutoEnterEnabled(value.automatic)
            .setActions(listOf(action(SMALL_BACK,R.drawable.small_back,tr(R.string.pip_back_10s, "Back 10 seconds")),if(value.paused) action(SMALL_PAUSE,R.drawable.small_play,tr(R.string.player_play, "Play")) else action(SMALL_PAUSE,R.drawable.small_pause,tr(R.string.player_pause, "Pause")),action(SMALL_FORWARD,R.drawable.small_forward,tr(R.string.pip_forward_10s, "Forward 10 seconds")))).build()
    }
    private fun shrink() {
        if(small) return
        updateSmallWindow(); small = true
        DiagnosticsLog.app.record("info","Small window")
        rotationHandler.removeCallbacks(releaseSurface)
        val size = PlaybackContract.Size(surface.holder.surfaceFrame.width(),surface.holder.surfaceFrame.height())
        if(size.width > 0 && surface.aspect <= 0) surface.frozen = SmallWindow.Frozen(size,model.player.picture() ?: size)
        controls.cancelGesture(); controls.playbackHidden(); controls.closeMenus(); for(view in listOf(controls,range)) view.visibility = View.GONE
        updateWindowMetrics()
    }
    private fun grow() {
        if(!small) return
        small = false
        DiagnosticsLog.app.record("info","Small window ended")
        rotationHandler.removeCallbacks(closeSmallWindow)
        if(!videoPlaying) video.visibility = View.GONE
        controls.visibility = View.VISIBLE
        setPlaybackScreenAwake(videoPlaying); if(videoPlaying) controls.showControls()
        // thawSurface() comes first unless the player returns in another size.
        rotationHandler.postDelayed(releaseSurface,TURN_MS); windowChanged()
    }
    // Back on the full screen the window is still small for a moment, and a surface that follows it rebuilds the output twice.
    // It is released once the player has the size the surface kept: nothing changes for mpv then.
    private fun thawSurface() {
        val size = surface.frozen?.surface ?: return
        if(!small && video.width == size.width && video.height == size.height) { rotationHandler.removeCallbacks(releaseSurface); rotationHandler.post(releaseSurface) }
    }
    override fun onPictureInPictureUiStateChanged(state: PictureInPictureUiState) {
        super.onPictureInPictureUiStateChanged(state)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            if (state.isTransitioningToPip) shrink() else if (!isInPictureInPictureMode) grow()
        }
    }
    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean,newConfig: Configuration) { super.onPictureInPictureModeChanged(isInPictureInPictureMode,newConfig); if(isInPictureInPictureMode) shrink() else grow() }
    private fun syncSystemRotation() {
        // A small window's own shape and size say nothing about the screen.
        if(small || isInPictureInPictureMode) return
        val automatic = Settings.System.getInt(contentResolver,Settings.System.ACCELEROMETER_ROTATION,1) != 0
        val screen = display?.mode?.let { PlaybackContract.Size(it.physicalWidth,it.physicalHeight) }
        if(screen != null && screen != rotationScreen) {
            // The first screen is no change. After one, the configuration can still describe the old screen for a moment.
            if(rotationScreen != null) { model.rotation.screenChanged(); screenSettling = true; rotationHandler.removeCallbacks(screenSettled); rotationHandler.postDelayed(screenSettled,TURN_MS) }
            rotationScreen = screen
        }
        val rotation = display?.rotation ?: 0
        val reverse = rotation >= 2
        val playback = model.orientation.requested(resources.configuration.smallestScreenWidthDp)
        val direction = if(playback != null || screenSettling) null else if(landscape) {
            if(reverse) ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        } else if(reverse) ActivityInfo.SCREEN_ORIENTATION_REVERSE_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        val system = model.rotation.update(automatic,direction)
        val requested = playback ?: system
        if(requestedOrientation != requested) requestedOrientation = requested
    }
    fun setFullscreen(enabled: Boolean) {
        fullscreen = enabled
        // The default rotation animation shows an SDR screenshot, which drops the panel out of HDR for a moment.
        window.attributes = window.attributes.apply { rotationAnimation = if(enabled) WindowManager.LayoutParams.ROTATION_ANIMATION_SEAMLESS else WindowManager.LayoutParams.ROTATION_ANIMATION_ROTATE }
        window.insetsController?.let { controller -> controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; if(enabled) controller.hide(WindowInsets.Type.systemBars()) else controller.show(WindowInsets.Type.systemBars()) }
        if(::bridge.isInitialized) bridge.emit("window","fullScreenSwitched",JSONArray().put(enabled))
    }
    fun updateWindowMetrics() {
        if(!::webHost.isInitialized) return
        model.player.subtitleLayout(root.height > root.width,small); subtitles.scale = if(small) SmallWindow.SUBTITLE_SCALE else 1.0
        // The page keeps its size behind a small window: it would lay itself out again for nothing.
        if(small) { val old = video.layoutParams as FrameLayout.LayoutParams; if(old.width != -1 || old.height != -1 || old.leftMargin != 0 || old.topMargin != 0) video.layoutParams = FrameLayout.LayoutParams(-1,-1); return }
        val width = root.width
        val height = root.height
        val fold = if(hinge.has("left")) Pane(hinge.getInt("left"),hinge.getInt("top"),hinge.getInt("right"),hinge.getInt("bottom")) else null
        val pane = WindowLayout.pane(width,height,fold)
        currentPane = pane
        val insets = currentInsets ?: root.rootWindowInsets
        val safe = insets?.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()) ?: android.graphics.Insets.NONE
        val caption = insets?.getInsets(WindowInsets.Type.captionBar()) ?: android.graphics.Insets.NONE
        val ime = insets?.getInsets(WindowInsets.Type.ime()) ?: android.graphics.Insets.NONE
        safeContent = WindowLayout.safeContent(pane,width,height,EdgeInsets(safe.left,safe.top,safe.right,safe.bottom))
        // Surfaces fill the pane. Only interactive content avoids cutouts; IME/caption are real occlusion.
        for(child in listOf(webHost.view,video)) {
            val available = WindowLayout.safeContent(pane,width,height,EdgeInsets(caption.left,caption.top,caption.right,maxOf(caption.bottom,if(child === webHost.view) ime.bottom else 0)))
            val old = child.layoutParams as FrameLayout.LayoutParams
            val w = available.right-available.left; val h = available.bottom-available.top
            if(old.width != w || old.height != h || old.leftMargin != available.left || old.topMargin != available.top) child.layoutParams = FrameLayout.LayoutParams(w,h).apply { leftMargin = available.left; topMargin = available.top }
        }
        val videoPane = WindowLayout.safeContent(pane,width,height,EdgeInsets(caption.left,caption.top,caption.right,caption.bottom))
        controls.applySafeInsets(EdgeInsets((safeContent.left-videoPane.left).coerceAtLeast(0),(safeContent.top-videoPane.top).coerceAtLeast(0),(videoPane.right-safeContent.right).coerceAtLeast(0),(videoPane.bottom-safeContent.bottom).coerceAtLeast(0)))
        val density = resources.displayMetrics.density
        val metrics = windowManager.currentWindowMetrics
        val webPane = WindowLayout.safeContent(pane,width,height,EdgeInsets(caption.left,caption.top,caption.right,maxOf(caption.bottom,ime.bottom)))
        val webSafe = JSONObject().put("left",(safeContent.left-webPane.left).coerceAtLeast(0)/density).put("top",(safeContent.top-webPane.top).coerceAtLeast(0)/density).put("right",(webPane.right-safeContent.right).coerceAtLeast(0)/density).put("bottom",(webPane.bottom-safeContent.bottom).coerceAtLeast(0)/density)
        val value = JSONObject().put("width",(webPane.right-webPane.left)/density).put("height",(webPane.bottom-webPane.top)/density).put("safeInsets",webSafe).put("density",density).put("displayId",display?.displayId ?: 0).put("refreshRate",display?.refreshRate ?: 60f).put("hinge",hinge).put("hdr",display?.isHdr == true).put("boundsWidth",metrics.bounds.width()).put("boundsHeight",metrics.bounds.height())
        val js = "window.tigerestWindowMetrics=$value;if(document.documentElement)document.documentElement.dataset.tigerestWindow=window.innerWidth<600?'compact':window.innerWidth<840?'medium':'expanded';window.dispatchEvent(new CustomEvent('tigerest-window-changed',{detail:window.tigerestWindowMetrics}));"
        webHost.view.evaluateJavascript(js,null)
    }
    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); if(small) updateWindowMetrics() else windowChanged() }
    private fun windowChanged() {
        syncSystemRotation()
        if(::surface.isInitialized && surface.visibility != View.VISIBLE && turned()) { rotationHandler.removeCallbacks(showSurface); showSurface.run() }
        root.requestApplyInsets(); updateWindowMetrics(); if(::controls.isInitialized) controls.refreshMetrics()
        // Noted at once: some systems report changes every few milliseconds, and restarting the wait each time would never end it.
        if(resources.displayMetrics.density != webDensity) { webDensity = resources.displayMetrics.density; remeasures = 0; rotationHandler.removeCallbacks(remeasureWeb); rotationHandler.postDelayed(remeasureWeb,REMEASURE_MS) }
    }
    override fun onDisplayAdded(displayId: Int) { updateWindowMetrics() }
    override fun onDisplayRemoved(displayId: Int) { updateWindowMetrics() }
    override fun onDisplayChanged(displayId: Int) { syncSystemRotation(); updateWindowMetrics() }
    private fun wakeWebViewCompositor() {
        if(!::webHost.isInitialized || isDestroyed) return
        if(::video.isInitialized && !videoPlaying && !small && video.visibility == View.VISIBLE) video.visibility = View.GONE
        webHost.view.onResume()
        webHost.view.resumeTimers()
        webHost.view.postInvalidateOnAnimation()
        webHost.view.evaluateJavascript(
            "requestAnimationFrame(()=>{const e=document.documentElement;if(e){e.style.opacity='0.999';requestAnimationFrame(()=>{e.style.opacity='';});}})",
            null
        )
    }
    override fun onResume() {
        super.onResume()
        syncSystemRotation()
        wakeWebViewCompositor()
        root.post { updateWindowMetrics(); wakeWebViewCompositor() }
        root.postDelayed({ wakeWebViewCompositor() }, 160)
        DiagnosticsLog.app.record("info","Activity resumed")
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if(hasFocus) {
            wakeWebViewCompositor()
            root.postDelayed({ wakeWebViewCompositor() }, 120)
        }
    }
    override fun onPause() { DiagnosticsLog.app.record("info","Activity paused"); if(::controls.isInitialized) controls.cancelGesture(); super.onPause() }
    override fun onStop() { super.onStop(); DiagnosticsLog.app.record("info","Activity stopped"); if(::webHost.isInitialized) { controls.playbackHidden();if(!isChangingConfigurations) model.player.background() } }
    override fun onSaveInstanceState(outState: Bundle) { if(::webHost.isInitialized) webHost.view.saveState(outState); super.onSaveInstanceState(outState) }
    override fun onDestroy() { rotationHandler.removeCallbacksAndMessages(null); serverAddressDialog?.dismiss(); contentResolver.unregisterContentObserver(rotationObserver); unregisterReceiver(smallWindowActions); getSystemService(DisplayManager::class.java).unregisterDisplayListener(this); webFileCallback?.onReceiveValue(null); if(::bridge.isInitialized) bridge.close(); if(::webHost.isInitialized) webHost.close(); super.onDestroy() }
    private companion object {
        const val NEXT_VIDEO_MS = 3000L; const val TURN_MS = 1000L; const val REMEASURE_MS = 300L; const val REMEASURE_TRIES = 10
        /** How long a small window waits for the next episode of the queue: a slow server can take its time. */
        const val NEXT_IN_SMALL_WINDOW_MS = 15000L
        const val SMALL_BACK = "io.github.roestzwiebler.purefin.SMALL_BACK"; const val SMALL_PAUSE = "io.github.roestzwiebler.purefin.SMALL_PAUSE"; const val SMALL_FORWARD = "io.github.roestzwiebler.purefin.SMALL_FORWARD"
    }
}
