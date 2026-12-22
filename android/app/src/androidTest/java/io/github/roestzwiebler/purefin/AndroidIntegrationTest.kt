package io.github.roestzwiebler.purefin

import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.json.JSONArray

class AndroidIntegrationTest {
 @Test fun persistedSettingsResetAndUnsupportedSettingsUseActualAndroidStorage() {
  val context = InstrumentationRegistry.getInstrumentation().targetContext
  val prefs = context.getSharedPreferences("client-settings", 0)
  val original = prefs.getString("values", null)
  try {
   val settings = SettingsStore(context)
   settings.set("video", "autoPictureInPicture", false)
   assertFalse(SettingsStore(context).bool("video", "autoPictureInPicture"))
   settings.reset("video"); assertTrue(settings.bool("video", "autoPictureInPicture"))
   assertThrows(IllegalArgumentException::class.java) { settings.set("video", "aiRife", true) }
  } finally { val editor = prefs.edit(); if (original == null) editor.remove("values") else editor.putString("values", original); editor.commit() }
 }
 @Test fun packagedMpvLoadsWithoutAnExternalPlayerApplication() {
  val context = InstrumentationRegistry.getInstrumentation().targetContext
  val player = PlaybackController(context, SettingsStore(context))
  try { val info = player.dispatch("mpvDiagnostics", JSONArray()) as org.json.JSONObject; assertTrue(info.getString("version").contains("mpv")) }
  finally { player.destroy() }
 }
}
