package io.github.roestzwiebler.purefin

import org.junit.Assert.*
import org.junit.Test

class CoreTest {
 @org.junit.Test fun encodedProxyPathsAndDefaultPortsMatchWebViewOrigins() {
  org.junit.Assert.assertEquals("https://example.test/media%20proxy/",ServerAddress.base("https://example.test/media%20proxy/web/index.html"))
  org.junit.Assert.assertEquals("https://example.test",ServerAddress.origin("https://EXAMPLE.test:443/web/index.html"))
 }
    @Test fun reverseProxyIsPreservedAndCredentialsRejected() {
        assertEquals("https://example.org/emby/", ServerAddress.base(" https://example.org/emby/web/index.html "))
        assertEquals("http://example.org:8096/", ServerAddress.base("example.org:8096"))
        for (url in listOf("file:///tmp/a", "javascript:alert(1)", "https://user:pass@example.org", "https://example.org/#secret")) {
            assertThrows(IllegalArgumentException::class.java) { ServerAddress.base(url) }
        }
    }
    @Test fun noSavedAddressIsEverMovedToADeveloperServer() {
        for (mode in listOf("tigerest", "custom", "")) assertNull(ServerAddress.movedDedicated("http://192.168.1.10:8096/", mode))
    }
    @Test fun replacedSessionRejectsLateEndAndPausePreservesTime() {
        val state = PlaybackState()
        val old = state.begin("old"); val current = state.begin("new")
        assertFalse(state.end(old)); assertTrue(state.active)
        state.update(current, 24.5, true, 1.5)
        assertEquals(24500L, state.positionMs); assertTrue(state.paused)
        assertTrue(state.end(current)); assertFalse(state.active)
    }
}
