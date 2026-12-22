package io.github.roestzwiebler.purefin
import android.app.Application
import androidx.lifecycle.AndroidViewModel
class ClientModel(application: Application): AndroidViewModel(application) {
    val settings = SettingsStore(application)
    val player = PlaybackController(application,settings)
    val rotation = SystemRotationPolicy()
    val orientation = PlaybackOrientation()
    var playbackTouchLocked = false
    override fun onCleared() { player.destroy() }
}
