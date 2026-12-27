package io.github.roestzwiebler.purefin

import android.content.pm.ActivityInfo
import org.junit.Assert.*
import org.junit.Test

class SystemRotationPolicyTest {
    @Test fun systemLockKeepsLastLandscapeEvenWhenDeviceAlreadyReportedPortrait() {
        val policy = SystemRotationPolicy()
        policy.update(true, ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE)
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT))
    }
    @Test fun reenablingSystemRotationReleasesLockAndAllowsANewDirection() {
        val policy = SystemRotationPolicy()
        policy.update(true, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        policy.update(false, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
            policy.update(true, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE))
    }
    @Test fun foldingToAScreenWithItsOwnLockLeavesTheDirectionToTheSystem() {
        // The lock of the cover screen arrives after the screen changed ...
        val after = SystemRotationPolicy()
        after.update(true, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        after.screenChanged()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, after.update(false, null))
        // ... or before it.
        val before = SystemRotationPolicy()
        before.update(true, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        before.update(false, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        before.screenChanged()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
            before.update(false, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT))
    }
    @Test fun lockingOnTheOtherScreenKeepsTheDirectionSeenThere() {
        val policy = SystemRotationPolicy()
        policy.update(true, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE)
        policy.screenChanged()
        policy.update(true, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE))
    }
    @Test fun startupWithSystemLockAlreadyOnRespectsTheSystemDirection() {
        val policy = SystemRotationPolicy()
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT))
    }
    @Test fun lockingDuringAVideoThePlayerTurnedKeepsTheDirectionFromBeforeIt() {
        val policy = SystemRotationPolicy()
        policy.update(true, ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)
        policy.update(true, null)
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, policy.update(false, null))
        assertEquals(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT,
            policy.update(false, ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE))
    }
}
