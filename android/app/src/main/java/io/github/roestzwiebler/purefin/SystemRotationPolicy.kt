package io.github.roestzwiebler.purefin

import android.content.pm.ActivityInfo

/** Captures the direction before OEM rotation-off policies jump back to portrait. */
class SystemRotationPolicy {
    private var autoRotate: Boolean? = null
    private var lastAutomaticDirection = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    private var lockedDirection = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    /**
     * A foldable changed to its other screen. Android keeps a rotation lock per screen, so folding can look
     * like the viewer locking the rotation, and the direction of one screen says nothing about the other.
     */
    fun screenChanged() {
        lastAutomaticDirection = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        lockedDirection = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }

    /** [currentDirection] is null while the player turns the screen itself: locking then keeps the direction from before the video. */
    fun update(automatic: Boolean, currentDirection: Int?): Int {
        if(automatic) {
            if(currentDirection != null) lastAutomaticDirection = currentDirection
            lockedDirection = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        } else if(autoRotate == true) {
            lockedDirection = lastAutomaticDirection
        }
        autoRotate = automatic
        return lockedDirection
    }
}
