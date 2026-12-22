package io.github.roestzwiebler.purefin

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** The client settings: [description] is the shared settings_description.json, [prefs] keeps what the user changed. */
class SettingsStore(private val prefs: SharedPreferences, description: String) {
    constructor(context: Context) : this(context.getSharedPreferences("client-settings", Context.MODE_PRIVATE),
        loadDescription(context))
    private val source = JSONArray(description)
    private val defaults = JSONObject()
    // The settings each page shows: the ones Android has that the description does not hide.
    private val shown = mutableMapOf<String, MutableSet<String>>()
    val values = JSONObject()
    val descriptions = JSONObject()
    val sections = JSONArray()
    var changed: (String, JSONObject) -> Unit = { _, _ -> }
    private val supported = mapOf(
        "appearance" to setOf("accent","builtInTheme"),
        "main" to setOf("enableMPV","userWebClient","serverConnectionMode","knownServers"),
        "audio" to setOf("channels","normalize"),
        "video" to setOf("hardwareDecoding","autoPictureInPicture","deinterlace","cache","aspect","sync_mode","default_playback_speed","audio_delay.normal","force_transcode_hevc","force_transcode_4k","force_transcode_av1","force_transcode_hdr","force_transcode_hi10p","force_transcode_dovi","always_force_transcode","allow_transcode_to_hevc","prefer_transcode_to_h265"),
        "mpv" to setOf("audioLanguage","subtitleLanguage","cachePause","deband","toneMapping"),
        "subtitles" to setOf("ass_scale_border_and_shadow","ass_style_override","vertical_position","placement","color","border_color","border_size","background_color","background_transparency","size","font","bold")
    )
    init {
        for (i in 0 until source.length()) {
            val group = source.getJSONObject(i); val name = group.getString("section")
            if (name == "__meta__") continue
            val entries = group.optJSONArray("values") ?: JSONArray()
            val raw = JSONObject(); val visible = JSONArray()
            for (j in 0 until entries.length()) {
                val entry = entries.getJSONObject(j); val key = entry.getString("value")
                var default = entry.opt("default") ?: ""
                if (default is JSONArray) default = SettingsPolicy.platformDefault(default)
                // Android has always detected the output's channels (MaxAudioChannels 6 for Emby).
                if (name == "audio" && key == "channels") default = "auto"
                if (name == "mpv" && key == "configMode") default = "embedded"
                if (name == "video" && key == "hardwareDecoding") default = "enabled"
                // The small window costs Android nothing: the same decoder goes on drawing.
                if (name == "video" && key == "autoPictureInPicture") default = true
                // PureFin: 4K remuxes reach ~80 Mbit/s; 75 MB buffers only ~7 s, 500 MB buffers ~50 s.
                if (name == "video" && key == "cache") default = 500
                if (name == "subtitles" && key == "font") default = "sans-serif"
                raw.put(key, default)
                if (key !in (supported[name] ?: emptySet()) || entry.optBoolean("hidden")) continue
                shown.getOrPut(name) { mutableSetOf() }.add(key)
                val description = JSONObject().put("key", key).put("displayName", entry.optString("display_name", key)).put("help", entry.optString("help"))
                entry.optString("input_type").takeIf { it.isNotEmpty() }?.let { description.put("inputType", it) }
                entry.optJSONObject("possible_range")?.let { description.put("range", it) }
                entry.optJSONArray("possible_values")?.let { options ->
                    val choices = JSONArray(); val seen = mutableSetOf<String>()
                    for (k in 0 until options.length()) {
                        val pair = options.getJSONArray(k); val value = pair.get(0)
                        if (pair.optJSONObject(2)?.has("platforms") == true || !seen.add(value.toString()) || value == "osx_compat") continue
                        choices.put(JSONObject().put("value",value).put("title",pair.getString(1)))
                    }
                    description.put("options",choices)
                }
                visible.put(description)
            }
            defaults.put(name,JSONObject(raw.toString())); values.put(name,raw)
            if (supported.containsKey(name)) { descriptions.put(name,visible); sections.put(JSONObject().put("key",name).put("order",group.optInt("order",i))) }
        }
        val saved = runCatching { JSONObject(prefs.getString("values","{}")!!) }.getOrDefault(JSONObject())
        for (section in supported.keys) {
            val savedSection = saved.optJSONObject(section) ?: continue
            for (key in supported[section]!!) if (savedSection.has(key)) runCatching { set(section,key,savedSection.get(key),false) }
        }
        // PureFin: no onboarding tour (onboardingTour.js is not loaded).
    }
    @Synchronized fun set(section: String, key: String, value: Any, notify: Boolean = true): Boolean {
        require(key in (supported[section] ?: emptySet())) { tr(R.string.error_setting_not_on_android, "This setting is not available on Android") }
        val validated = SettingsPolicy.validate(section,key,value,defaults.getJSONObject(section).get(key))
        val description = descriptions.optJSONArray(section)
        if (description != null) for (i in 0 until description.length()) {
            val entry = description.getJSONObject(i)
            if (entry.getString("key") == key && entry.has("options")) {
                val options = entry.getJSONArray("options")
                require((0 until options.length()).any { val option = options.getJSONObject(it).get("value"); if (option is Number && validated is Number) option.toDouble() == validated.toDouble() else option.toString() == validated.toString() }) { tr(R.string.error_invalid_choice, "Invalid choice") }
            }
        }
        values.getJSONObject(section).put(key,validated)
        prefs.edit().putString("values",values.toString()).apply()
        if (notify) changed(section,JSONObject(values.getJSONObject(section).toString()))
        return true
    }
    /**
     * Reset this page resets what the page shows. Hidden entries stay, as on the desktop:
     * the server address and the remembered servers, whether the usage tour was seen,
     * the home's library layout, the audio delay.
     */
    @Synchronized fun reset(section: String): Boolean {
        require(supported.containsKey(section))
        for (key in shown[section].orEmpty()) values.getJSONObject(section).put(key,defaults.getJSONObject(section).get(key))
        prefs.edit().putString("values",values.toString()).apply(); changed(section,JSONObject(values.getJSONObject(section).toString())); return true
    }
    /**
     * What a page sets. Which server the client opens is chosen on the bundled chooser
     * ([fromAssets]); a server's own page may only name the remembered server it is.
     */
    @Synchronized fun setFromPage(section: String, key: String, value: Any, fromAssets: Boolean): Boolean {
        if (!fromAssets && section == "main" && key in CONNECTION)
            require(key == "knownServers" && onlyNamesServers(string(section,key),value.toString())) { tr(R.string.error_page_cannot_change_connection, "The web page is not allowed to change connection settings") }
        return set(section,key,value)
    }
    companion object {
        private val CONNECTION = setOf("userWebClient","serverConnectionMode","knownServers")
        private fun loadDescription(context: Context): String {
            val preferred = "shared/settings_description.${if (KinoLang.german) "de" else "en"}.json"
            return runCatching { context.assets.open(preferred).bufferedReader().use { it.readText() } }
                .getOrElse { context.assets.open("shared/settings_description.en.json").bufferedReader().use { it.readText() } }
        }
        /** Whether two remembered-server lists hold the same servers at the same addresses, in the same order. */
        fun onlyNamesServers(before: String, after: String): Boolean {
            if (before.isBlank() || after.length > 32768) return false
            return runCatching {
                val was = JSONObject(before); val now = JSONObject(after)
                val wasServers = was.remove("servers") as? JSONArray ?: return false
                val nowServers = now.remove("servers") as? JSONArray ?: return false
                if (canonical(was) != canonical(now) || wasServers.length() != nowServers.length()) return false
                (0 until wasServers.length()).all { i ->
                    val a = JSONObject(wasServers.getJSONObject(i).toString()); val b = JSONObject(nowServers.getJSONObject(i).toString())
                    for (shown in listOf("name","kind","serverId")) { a.remove(shown); b.remove(shown) }
                    a.length() > 0 && canonical(a) == canonical(b)
                }
            }.getOrDefault(false)
        }
        private fun canonical(value: Any?): String = when (value) {
            is JSONObject -> value.keys().asSequence().sorted().joinToString(",","{","}") { JSONObject.quote(it) + ":" + canonical(value.opt(it)) }
            is JSONArray -> (0 until value.length()).joinToString(",","[","]") { canonical(value.opt(it)) }
            is String -> JSONObject.quote(value)
            else -> value.toString()
        }
    }
    fun get(section: String, key: String): Any = values.getJSONObject(section).get(key)
    fun string(section: String, key: String) = get(section,key).toString()
    fun number(section: String, key: String) = string(section,key).toDoubleOrNull() ?: 0.0
    fun bool(section: String, key: String) = get(section,key) == true
}
