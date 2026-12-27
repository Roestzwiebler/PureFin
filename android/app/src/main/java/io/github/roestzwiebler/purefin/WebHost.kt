package io.github.roestzwiebler.purefin

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

@SuppressLint("SetJavaScriptEnabled")
class WebHost(private val activity: MainActivity, val view: WebView, private val settings: SettingsStore, private val bridge: BridgeDispatcher) {
    companion object { const val ASSET_ORIGIN = "https://appassets.androidplatform.net"; const val ONBOARDING = "$ASSET_ORIGIN/assets/shared/find-webclient.html" }
    private val loader = WebViewAssetLoader.Builder().addPathHandler("/assets/",WebViewAssetLoader.AssetsPathHandler(activity)).build()
    private var script: ScriptHandler? = null
    private var configured = ""
    private data class Selection(val target: String, val previousAddress: String, val previousMode: String, val history: String, var started: Boolean = false, var mainUrl: String = target)
    private var selection: Selection? = null
    private var selectionError = false
    private var returning = false
    private var returnOrigin = ASSET_ORIGIN
    // A server page that did not load, or lost one of its scripts on the way, stays blank for good. It is loaded
    // again, with growing pauses, until it shows something.
    private var attempts = 0
    private val loadAgain = Runnable { view.evaluateJavascript("!!document.querySelector('.page,.view')") { shown ->
        if(shown == "true") attempts = 0 else { attempts++; if(view.isShown) view.reload() else retry() }
    } }
    private fun retry() { view.removeCallbacks(loadAgain); view.postDelayed(loadAgain,2000L shl attempts.coerceAtMost(4)) }
    init {
        require(WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) { tr(R.string.error_update_webview, "Please update Android System WebView and try again") }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        view.setBackgroundColor(android.graphics.Color.rgb(16,16,16))
        with(view.settings) { javaScriptEnabled = true; domStorageEnabled = true; mediaPlaybackRequiresUserGesture = false; allowFileAccess = false; allowContentAccess = true; mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE; setSupportMultipleWindows(false); userAgentString = WindowLayout.webUserAgent(userAgentString,BuildConfig.VERSION_NAME) }
        view.webViewClient = object: WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = loader.shouldInterceptRequest(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if(!request.isForMainFrame) return false
                val address = request.url.toString()
                val origin = runCatching { ServerAddress.origin(address.substringBefore('?').substringBefore('#')) }.getOrNull() ?: return true
                val saved = settings.string("main","userWebClient")
                val allowed = origin == ASSET_ORIGIN || (saved.isNotBlank() && runCatching { ServerAddress.origin(saved) }.getOrNull() == origin)
                if(allowed) {
                    selection?.let { if(origin != ASSET_ORIGIN) it.mainUrl = address }
                    // A document-start script registered during this callback misses the already
                    // starting navigation. Restart it after registration when switching servers.
                    // The asset origin is already in the allowlist. Keep the
                    // current server registered so history Back/Cancel injects
                    // its bridge even when WebView skips this callback.
                    if(origin != ASSET_ORIGIN && configured != origin) { configure(origin); view.post { view.loadUrl(address) }; return true }
                    return false
                }
                if(request.url.scheme in listOf("http","https")) activity.openExternal(address)
                return true
            }
            override fun onPageStarted(view: WebView,url: String,favicon: Bitmap?) {
                selection?.let { if(url == it.target) it.started = true; if(!url.startsWith(ASSET_ORIGIN)) it.mainUrl = url }
                bridge.pageStarted(); activity.loading(true)
            }
            override fun onPageFinished(view: WebView,url: String) {
                if(returning && !url.startsWith(ONBOARDING)) { returning = false; returnToChooser() }
                selection?.let { pending ->
                    if(pending.started && url == view.url && runCatching { ServerAddress.origin(url.substringBefore('?').substringBefore('#')) == ServerAddress.origin(pending.target.substringBefore('?').substringBefore('#')) }.getOrDefault(false)) {
                        // Only a loaded server page becomes a remembered server.
                        if(pending.history.isNotEmpty()) runCatching { settings.set("main","knownServers",pending.history) }
                        selection = null; view.clearHistory()
                    }
                }
                if(url.startsWith(ASSET_ORIGIN)) { attempts = 0; view.removeCallbacks(loadAgain) } else if(attempts > 0) retry()
                DiagnosticsLog.app.record("info","WebView main document loaded"); activity.loading(false); activity.updateWindowMetrics()
            }
            override fun onReceivedError(view: WebView,request: WebResourceRequest,error: android.webkit.WebResourceError) { if(request.isForMainFrame) {
                DiagnosticsLog.app.record("error","WebView main document load failed code=${error.errorCode}")
                val first = attempts == 0
                if(!rollbackSelection(errorPage = true)) retry()
                if(first) activity.webError(tr(R.string.error_page_load_code, "The page could not be loaded (%1\$d), please check the connection", error.errorCode))
            } else if(request.url.path.orEmpty().let { it.endsWith(".js") || it.endsWith(".css") } && request.url.toString().startsWith(configured)) retry() }
            override fun onReceivedHttpError(view: WebView,request: WebResourceRequest,response: WebResourceResponse) {
                if(request.isForMainFrame) { val first = attempts == 0; if(!rollbackSelection() && response.statusCode >= 500) retry(); if(first) activity.webError(tr(R.string.error_page_load_http, "The page could not be loaded (HTTP %1\$d), please check the address", response.statusCode)) }
            }
            override fun onReceivedSslError(view: WebView,handler: android.webkit.SslErrorHandler,error: android.net.http.SslError) {
                handler.cancel()
                val mainUrl = selection?.mainUrl ?: view.url
                if(error.url.substringBefore('#') == mainUrl?.substringBefore('#')) { rollbackSelection(); if(attempts == 0) activity.webError(tr(R.string.error_invalid_ssl, "Invalid server certificate, please check the address")) }
            }
        }
        view.webChromeClient = object: WebChromeClient() {
            override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?, result: android.webkit.JsPromptResult): Boolean {
                if(message != "Tigerest.ServerAddress") return super.onJsPrompt(view,url,message,defaultValue,result)
                if(url.substringBefore('?').substringBefore('#') != ONBOARDING) { result.cancel(); return true }
                activity.editServerAddress(defaultValue.orEmpty()) { value -> if(value == null) result.cancel() else result.confirm(value) }
                return true
            }
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if(BuildConfig.DEBUG && message.message().startsWith("TGS phase ")) android.util.Log.i("TigerestWeb",message.message())
                // Server scripts can include authenticated URLs in errors. Keep diagnostics structural.
                if(BuildConfig.DEBUG && message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) android.util.Log.e("TigerestWeb","Web script error at line ${message.lineNumber()}")
                if(message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) DiagnosticsLog.app.record("error","WebView script error at line ${message.lineNumber()}")
                return true
            }
            override fun onShowFileChooser(webView: WebView,callback: android.webkit.ValueCallback<Array<android.net.Uri>>,params: FileChooserParams): Boolean { activity.chooseWebFile(callback,params.createIntent()); return true }
        }
        view.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            activity.startSystemDownload(url,null,contentDisposition,mimeType,userAgent)
        }
    }
    private fun configure(origin: String) {
        if(configured == origin) return
        script?.remove(); if(configured.isNotEmpty()) { bridge.listenerReplaced(); WebViewCompat.removeWebMessageListener(view,"tigerestNative") }
        val allowed = setOf(ASSET_ORIGIN,origin)
        WebViewCompat.addWebMessageListener(view,"tigerestNative",allowed) { _,message,source,isMain,reply ->
            val page = source.toString().trimEnd('/')
            if(isMain && page in allowed) message.data?.let { bridge.request(it,reply,page == ASSET_ORIGIN) }
        }
        val bootstrap = JSONObject().put("version",BuildConfig.VERSION_NAME).put("buildNumber",listOf(BuildConfig.VERSION_CODE.toString(),BuildConfig.GIT_REVISION).filter { it.isNotEmpty() }.joinToString(" · ")).put("deviceName","${android.os.Build.MODEL} / Android").put("mode","mobile").put("userAgent",view.settings.userAgentString).put("scriptPath","$ASSET_ORIGIN/assets/shared").put("mpvConfigMode","embedded").put("mpvConfigDir",tr(R.string.mpv_config_saved_in_app, "Saved in the app")).put("settings",settings.values).put("sections",settings.sections).put("settingsDescriptions",settings.descriptions).put("language",KinoLang.code)
        val stringsJson = runCatching { JSONObject(asset("i18n/${KinoLang.code}.json")) }.getOrElse { JSONObject(asset("i18n/en.json")) }
        // PureFin: exclude custom home wall, community, watch-together, legacy updater, and Emby tweaks.
        val nativeFiles = listOf("serverKind.js","liveMotion.js","mpvVideoPlayer.js","mpvAudioPlayer.js","inputPlugin.js","sessionNavigationPlugin.js","jellyfinPlugin.js","connectivityHelper.js","serverHistory.js","nativeshell.js","offline.js","webAppearance.js","ambientBackdrop.js")
        val injected = StringBuilder("(()=>{if(window!==window.top)return;\nwindow.__tigerestBootstrap=${bootstrap};\nwindow.__purefinStrings=${stringsJson};\nwindow.purefinT=function(key,vars){let s=(window.__purefinStrings&&window.__purefinStrings[key])||key;if(vars)for(const [k,v] of Object.entries(vars))s=s.replaceAll('{'+k+'}',String(v??''));return s;};\n").append(asset("androidBridge.js"))
        for(file in nativeFiles) {
            if(BuildConfig.DEBUG) injected.append("\nconsole.info('TGS phase start $file');")
            injected.append("\n;(function(){\n").append(asset("shared/$file")).append("\n}).call(window);\n")
            if(BuildConfig.DEBUG) injected.append("\nconsole.info('TGS phase done $file');")
        }
        // PureFin: Version & GitHub release update dialog.
        injected.append("\n;(function(){\n").append(asset("kinoVersion.js")).append("\n}).call(window);\n")
        injected.append("\ndocument.addEventListener('DOMContentLoaded',()=>{const style=document.createElement('style');style.textContent=").append(JSONObject.quote(asset("androidResponsive.css"))).append(";document.head.appendChild(style);});")
        injected.append("\n").append(asset("androidResponsive.js"))
        injected.append("\n})();")
        script = WebViewCompat.addDocumentStartJavaScript(view,injected.toString(),allowed)
        configured = origin
    }
    private fun asset(path: String) = activity.assets.open(path).bufferedReader().use { it.readText() }
    fun open(url: String) { returning = false; val origin = if(url.startsWith(ASSET_ORIGIN)) ASSET_ORIGIN else ServerAddress.origin(url.substringBefore('?').substringBefore('#')); configure(origin); view.loadUrl(url) }
    private fun moveDedicatedAddress(): Boolean {
        val moved = ServerAddress.movedDedicated(settings.string("main","userWebClient"),settings.string("main","serverConnectionMode")) ?: return false
        settings.set("main","userWebClient",moved)
        return true
    }
    fun openSaved() { moveDedicatedAddress(); val saved = settings.string("main","userWebClient"); open(saved.ifBlank { ONBOARDING }) }
    fun finishServerSelection(server: String, mode: String, target: String, history: String = ""): Boolean {
        if(selection != null || view.url?.substringBefore('?')?.substringBefore('#') != ONBOARDING) return false
        require(mode in setOf("custom","tigerest"))
        val origin = ServerAddress.origin(server)
        require(origin == ServerAddress.origin(target))
        if(history.isNotEmpty()) SettingsPolicy.validate("main","knownServers",history,"")
        returning = false
        val chosen = Selection(target,settings.string("main","userWebClient"),settings.string("main","serverConnectionMode"),history)
        selection = chosen
        settings.set("main","userWebClient",server); settings.set("main","serverConnectionMode",mode)
        // The dispatcher posts the chooser's answer right after this. It goes first: once the listener is replaced nothing reaches the chooser.
        view.post { view.post { if(selection === chosen) { configure(origin); view.loadUrl(target) } } }
        return true
    }
    /** [errorPage]: the WebView is about to put its own error page up, so the way back starts once that is there. */
    fun rollbackSelection(failed: Boolean = true,errorPage: Boolean = false): Boolean {
        val pending = selection ?: return false
        selection = null
        selectionError = failed
        settings.set("main","userWebClient",pending.previousAddress); settings.set("main","serverConnectionMode",pending.previousMode)
        returnOrigin = if(pending.previousAddress.isBlank()) ASSET_ORIGIN else ServerAddress.origin(pending.previousAddress)
        returning = errorPage
        // Not from within the WebView's own callback: stopping the load there crashes it.
        if(!errorPage) view.post { view.stopLoading(); returnToChooser() }
        return true
    }
    private fun returnToChooser() {
        configure(returnOrigin)
        val history = view.copyBackForwardList()
        val chooser = (history.currentIndex downTo 0).firstOrNull { history.getItemAtIndex(it).url.startsWith(ONBOARDING) }
        if(chooser != null && chooser < history.currentIndex) view.goBackOrForward(chooser - history.currentIndex)
        else if(chooser == history.currentIndex) view.reload()
        else view.loadUrl("$ONBOARDING?choose=1")
    }
    fun takeServerSelectionError(): Boolean = selectionError.also { selectionError = false }
    fun restore(state: android.os.Bundle) {
        // A page saved on the old address is not restored.
        if(moveDedicatedAddress()) { openSaved(); return }
        val saved = settings.string("main","userWebClient")
        configure(if(saved.isBlank()) ASSET_ORIGIN else ServerAddress.origin(saved))
        if(view.restoreState(state) == null) openSaved()
    }
    fun applySettings() { view.settings.setSupportZoom(false); view.settings.builtInZoomControls = false; view.settings.displayZoomControls = false }
    fun close() { view.removeCallbacks(loadAgain); script?.remove(); view.destroy() }
}
