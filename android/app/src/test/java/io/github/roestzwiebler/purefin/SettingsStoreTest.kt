package io.github.roestzwiebler.purefin
import android.content.SharedPreferences
import java.io.File
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class SettingsStoreTest {
 /** Preferences kept in memory; the store saves one JSON document under "values". */
 private class Prefs : SharedPreferences, SharedPreferences.Editor {
  val saved = mutableMapOf<String, Any?>()
  override fun getAll(): MutableMap<String, *> = saved
  override fun getString(key: String?, fallback: String?): String? = saved[key] as String? ?: fallback
  override fun getStringSet(key: String?, fallback: MutableSet<String>?): MutableSet<String>? = fallback
  override fun getInt(key: String?, fallback: Int) = fallback
  override fun getLong(key: String?, fallback: Long) = fallback
  override fun getFloat(key: String?, fallback: Float) = fallback
  override fun getBoolean(key: String?, fallback: Boolean) = fallback
  override fun contains(key: String?) = saved.containsKey(key)
  override fun edit(): SharedPreferences.Editor = this
  override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
  override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
  override fun putString(key: String?, value: String?): SharedPreferences.Editor { saved[key!!] = value; return this }
  override fun putStringSet(key: String?, value: MutableSet<String>?): SharedPreferences.Editor = this
  override fun putInt(key: String?, value: Int): SharedPreferences.Editor = this
  override fun putLong(key: String?, value: Long): SharedPreferences.Editor = this
  override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = this
  override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = this
  override fun remove(key: String?): SharedPreferences.Editor { saved.remove(key); return this }
  override fun clear(): SharedPreferences.Editor { saved.clear(); return this }
  override fun commit() = true
  override fun apply() {}
 }
 private val description = File("../../resources/settings/settings_description.en.json").readText()
 private val servers = """{"servers":[{"address":"https://media.example/","mode":"custom"}]}"""
 private fun configured(prefs: Prefs) = SettingsStore(prefs, description).apply {
  set("main", "userWebClient", "https://media.example/"); set("main", "serverConnectionMode", "custom")
  set("main", "knownServers", servers)
 }

 @Test fun leavingDuringAVideoShrinksItUnlessSwitchedOff() {
  val store = SettingsStore(Prefs(), description)
  assertTrue(store.bool("video", "autoPictureInPicture"))
  val video = store.descriptions.getJSONArray("video")
  val entry = (0 until video.length()).map { video.getJSONObject(it) }.single { it.getString("key") == "autoPictureInPicture" }
  // The shared text is the iPhone's, where the sound goes on.
  assertFalse(entry.getString("help").contains("iPhone")); assertTrue(entry.getString("help").contains("pauses"))
  store.set("video", "autoPictureInPicture", false)
  assertFalse(store.bool("video", "autoPictureInPicture"))
 }

 @Test fun restoringTheClientPageKeepsTheServerAndTheTour() {
  val prefs = Prefs(); val store = configured(prefs)
  store.set("main", "enableMPV", false)
  val heard = mutableListOf<Pair<String, JSONObject>>(); store.changed = { section, values -> heard += section to values }
  assertTrue(store.reset("main"))
  assertEquals("enableMPV", true, store.get("main", "enableMPV"))
  assertEquals("https://media.example/", store.string("main", "userWebClient"))
  assertEquals("custom", store.string("main", "serverConnectionMode"))
  assertEquals(servers, store.string("main", "knownServers"))
  // The page hears the section once, with the server still in it.
  assertEquals(listOf("main"), heard.map { it.first })
  assertEquals("https://media.example/", heard.single().second.getString("userWebClient"))
  assertEquals(true, heard.single().second.getBoolean("enableMPV"))
  // The next start reads the same: the server is not asked for again.
  val restarted = SettingsStore(prefs, description)
  assertEquals("https://media.example/", restarted.string("main", "userWebClient"))
  assertEquals("custom", restarted.string("main", "serverConnectionMode"))
  assertEquals(servers, restarted.string("main", "knownServers"))
  assertEquals(true, restarted.get("main", "enableMPV"))
 }
 @Test fun restoringAPageLeavesItsOtherHiddenSettings() {
  val prefs = Prefs(); val store = configured(prefs)
  store.set("video", "audio_delay.normal", 120); store.set("video", "cache", 150)
  store.reset("video")
  // PureFin: 500 MB default buffer, no custom home wall.
  assertEquals(500, store.get("video", "cache")); assertEquals(120, store.get("video", "audio_delay.normal"))
  // Another page's reset does not touch the client page.
  assertEquals("https://media.example/", store.string("main", "userWebClient"))
 }
 @Test fun aPageResetsEverySettingItShows() {
  val store = SettingsStore(Prefs(), description)
  for (i in 0 until store.sections.length()) {
   val section = store.sections.getJSONObject(i).getString("key"); val page = store.descriptions.getJSONArray(section)
   val before = JSONObject(store.values.getJSONObject(section).toString())
   // Change what can be changed without knowing the setting: a switch flips, a choice moves to its last option,
   // a colour (appearance.accent) moves to another colour.
   val changed = mutableListOf<String>()
   for (j in 0 until page.length()) {
    val entry = page.getJSONObject(j); val key = entry.getString("key"); val current = before.get(key)
    val options = entry.optJSONArray("options")
    val next = when {
     current is Boolean -> !current
     options != null && options.length() > 1 -> (0 until options.length()).map { options.getJSONObject(it).get("value") }.last { it.toString() != current.toString() }
     current is String && Regex("^#[0-9A-Fa-f]{6}$").matches(current) -> if (current.equals("#5CDEC6", true)) "#FFB638" else "#5CDEC6"
     else -> null
    } ?: continue
    store.set(section, key, next); changed += key
   }
   assertTrue("$section has settings to change", changed.isNotEmpty())
   store.reset(section)
   for (key in changed) assertEquals("$section.$key", before.get(key).toString(), store.get(section, key).toString())
  }
 }
 // PureFin: no onboarding tour, so no tour state on startup.
 @Test fun noTourStateIsWritten() {
  val upgraded = Prefs().apply { putString("values", """{"main":{"enableMPV":false}}""") }
  val store = SettingsStore(upgraded, description)
  assertEquals(false, store.get("main", "enableMPV"))
  assertEquals("", store.string("main", "onboardingTour"))
 }

 @Test fun aServersPageCannotChooseTheServerButMayNameIt() {
  val store = configured(Prefs())
  for ((key, value) in listOf("userWebClient" to "https://evil.example/", "serverConnectionMode" to "tigerest",
    "knownServers" to """{"servers":[{"address":"https://evil.example/","mode":"custom"}]}""",
    "knownServers" to """{"servers":[{"address":"https://media.example/","mode":"custom"},{"address":"https://evil.example/","mode":"custom"}]}""",
    "knownServers" to ""))
   assertThrows(key, IllegalArgumentException::class.java) { store.setFromPage("main", key, value, false) }
  assertEquals("https://media.example/", store.string("main", "userWebClient"))
  assertEquals("custom", store.string("main", "serverConnectionMode"))
  assertEquals(servers, store.string("main", "knownServers"))
  // What nativeshell.js writes on the server's page: the name of the server it is.
  val named = """{"servers":[{"address":"https://media.example/","mode":"custom","name":"Living room","kind":"emby","serverId":"abc"}]}"""
  assertTrue(store.setFromPage("main", "knownServers", named, false))
  assertEquals(named, store.string("main", "knownServers"))
  // The app's own chooser chooses; the page's other settings stay its own.
  assertTrue(store.setFromPage("main", "userWebClient", "https://other.example/", true))
  assertEquals("https://other.example/", store.string("main", "userWebClient"))
  assertTrue(store.setFromPage("main", "enableMPV", false, false))
 }

 @Test fun onlyNamesServersComparesTheServersNotTheirNames() {
  val one = """{"servers":[{"key":"custom:https://a.example/","mode":"custom","address":"https://a.example/","lastUsed":1}]}"""
  assertTrue(SettingsStore.onlyNamesServers(one, """{"servers":[{"lastUsed":1,"name":"A","address":"https://a.example/","mode":"custom","key":"custom:https://a.example/"}]}"""))
  assertFalse(SettingsStore.onlyNamesServers(one, """{"servers":[{"key":"custom:https://a.example/","mode":"custom","address":"https://a.example/","lastUsed":2}]}"""))
  assertFalse(SettingsStore.onlyNamesServers(one, """{"version":2,"servers":[{"key":"custom:https://a.example/","mode":"custom","address":"https://a.example/","lastUsed":1}]}"""))
  assertFalse(SettingsStore.onlyNamesServers("", one))
  assertFalse(SettingsStore.onlyNamesServers(one, "not json"))
  assertFalse(SettingsStore.onlyNamesServers("""{"servers":[{"name":"A"}]}""", """{"servers":[{"name":"B"}]}"""))
 }
 @Test fun pureFinAppearanceDefaults() {
  val store = SettingsStore(Prefs(), description)
  assertEquals("#38D9FF", store.string("appearance", "accent"))
  assertEquals(false, store.bool("appearance", "builtInTheme"))
  store.set("appearance", "builtInTheme", true)
  assertEquals(true, store.bool("appearance", "builtInTheme"))
  store.reset("appearance")
  assertEquals(false, store.bool("appearance", "builtInTheme"))
  assertEquals("#38D9FF", store.string("appearance", "accent"))
 }

}
