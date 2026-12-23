package io.github.roestzwiebler.purefin

import android.content.Intent
import android.net.Uri
import androidx.webkit.JavaScriptReplyProxy
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class BridgeDispatcher(private val activity: MainActivity, private val settings: SettingsStore, private val player: PlaybackController) {
    private val worker = Executors.newSingleThreadExecutor()
    private val ui = android.os.Handler(android.os.Looper.getMainLooper())
    private val network = Executors.newCachedThreadPool()
    private val http = OkHttpClient.Builder().connectTimeout(8,TimeUnit.SECONDS).readTimeout(12,TimeUnit.SECONDS).followRedirects(false).build()
    private var proxy: JavaScriptReplyProxy? = null
    @Volatile private var epoch = 0L
    private var leaving = false
    private var connection = 0L
    init { DiagnosticsLog.app.setScope("") }
    fun pageStarted() { leaving = false; epoch++; proxy = null; DiagnosticsLog.app.setScope("") }
    /**
     * The page's listener gives way to one for another server. Until that server's page starts, the page
     * still shown asks through the new listener, which has nobody to answer to: an answer crashes the WebView.
     */
    fun listenerReplaced() { leaving = true; epoch++; proxy = null }
    fun emit(component: String, signal: String, args: JSONArray = JSONArray()) {
        val target = proxy ?: return
        val generation = epoch
        activity.runOnUiThread { if(generation == epoch && proxy === target) target.postMessage(JSONObject().put("component",component).put("signal",signal).put("args",args).toString()) }
    }
    /** [fromAssets]: the page is one of the app's own (the server chooser), not a server's. */
    fun request(text: String, reply: JavaScriptReplyProxy, fromAssets: Boolean = false) {
        if(leaving || text.length > 1024*1024) return
        proxy = reply; val generation = epoch
        val request = runCatching { JSONObject(text) }.getOrNull() ?: return
        val component = request.optString("component")
        val method = request.optString("method")
        val executor = worker
        val operation = Runnable {
            if(generation != epoch) return@Runnable
            val id = request.optLong("id"); if(id <= 0) return@Runnable
            val response = JSONObject().put("id",id)
            try { response.put("result",call(request.getString("component"),request.getString("method"),request.optJSONArray("args") ?: JSONArray(),fromAssets) ?: JSONObject.NULL) }
            catch(error: Exception) { DiagnosticsLog.app.record("error","Bridge operation failed: ${error.javaClass.simpleName}"); response.put("error",if(error is IllegalArgumentException || error is IllegalStateException) error.message?.take(180) ?: tr(R.string.error_invalid_action, "Invalid action") else tr(R.string.error_app_action_failed, "App action failed, please try again")) }
            // Preserve signal-before-reply ordering even when the operation ran
            // on main; callers may start a new session immediately after stop.
            ui.post { if(generation == epoch) reply.postMessage(response.toString()) }
        }
        // Playback commands share the owner thread with Surface callbacks, MPV
        // event processing and gestures. A worker load must not interleave an old
        // file's finish/stop, and diagnostics must never read Views off-thread.
        val onUi = component in setOf("player","settings","window") ||
            component == "system" && method in setOf("systemInformation","debugInformation","finishServerSelection","takeServerSelectionError")
        if(onUi) activity.runOnUiThread(operation) else executor.execute(operation)
    }
    private fun call(component: String, method: String, args: JSONArray, fromAssets: Boolean): Any? = when(component) {
        "player" -> player.dispatch(method,args)
        "settings" -> when(method) {
            "setValue" -> settings.setFromPage(args.getString(0),args.getString(1),args.get(2),fromAssets)
            "resetToDefault" -> settings.reset(args.getString(0))
            "value" -> settings.get(args.getString(0),args.getString(1))
            else -> throw IllegalArgumentException(tr(R.string.error_invalid_settings_action, "Invalid settings action"))
        }
        "system" -> when(method) {
            "finishServerSelection" -> activity.webHost.finishServerSelection(args.getString(0),args.getString(1),args.getString(2),args.optString(3,""))
            "takeServerSelectionError" -> activity.webHost.takeServerSelectionError()
            "hello" -> true
            "getUserAgent" -> "PureFin Android/${BuildConfig.VERSION_NAME}"
            "systemInformation", "debugInformation" -> activity.diagnostics()
            "isAddressOnLocalSubnet" -> false // PureFin: no hardcoded LAN developer server
            "checkServerConnectivity" -> { val address = args.getString(0); val token = ++connection; val generation = epoch
                network.execute {
                    var success = false; var web = ""; var error = tr(R.string.error_server_unreachable, "Cannot reach the Jellyfin server, please check the network and the address")
                    runCatching {
                        val base = ServerAddress.base(address)
                        http.newCall(Request.Builder().url(base+"System/Info/Public").build()).execute().use { response ->
                            require(response.isSuccessful); val info = JSONObject(response.body?.string() ?: "{}"); require(info.has("Id") || info.has("Version"))
                            web = base+"web/index.html"; success = true
                        }
                    }.onFailure { if(it is IllegalArgumentException) error = it.message ?: error }
                    activity.runOnUiThread { if(token == connection && generation == epoch) emit("system","serverConnectivityResult",JSONArray().put(address).put(success).put(web).put(error)) }
                }; true
            }
            "cancelServerConnectivity" -> { connection++; true }
            "openExternalUrl" -> { val uri = Uri.parse(args.getString(0)); require(uri.scheme in listOf("http","https")); activity.runOnUiThread { activity.openExternal(uri.toString()) }; true }
            "startDownload" -> {
                val info = args.optJSONObject(0) ?: throw IllegalArgumentException(tr(R.string.error_invalid_download_data, "Invalid download data"))
                val url = info.optString("url").trim()
                val uri = Uri.parse(url); require(uri.scheme in listOf("http","https"))
                val fileName = info.optString("fileName").ifBlank { info.optString("filename") }.ifBlank { info.optString("title") }.ifBlank { null }
                activity.runOnUiThread { activity.startSystemDownload(url,fileName) }
                true
            }
            "exit" -> { activity.runOnUiThread { activity.finish() }; true }
            "restart" -> { activity.runOnUiThread { activity.webHost.openSaved() }; true }
            else -> throw IllegalArgumentException(tr(R.string.error_not_supported_android, "Not supported on Android"))
        }
        "window" -> when(method) {
            "isFullScreen" -> activity.fullscreen
            "setFullScreen" -> { activity.runOnUiThread { activity.setFullscreen(args.getBoolean(0)) }; true }
            "requestPlaybackFullScreen" -> { activity.runOnUiThread { activity.setFullscreen(true) }; true }
            "beginPlaybackSession", "endPlaybackSession" -> { activity.runOnUiThread { if(method == "beginPlaybackSession") activity.beginPlaybackSession() else activity.endPlaybackSession() }; true }
            "setCursorVisibility" -> true // Android keeps a pointer visible when a pointer device is present.
            else -> throw IllegalArgumentException(tr(R.string.error_invalid_window_action, "Invalid window action"))
        }
        else -> throw IllegalArgumentException(tr(R.string.error_invalid_app_component, "Invalid app component"))
    }
    fun close() { epoch++; proxy = null; DiagnosticsLog.app.setScope(""); worker.shutdownNow(); network.shutdownNow() }
}
