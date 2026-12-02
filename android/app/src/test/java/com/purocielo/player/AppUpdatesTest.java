package com.purocielo.player;
import java.net.URL;
import org.junit.Test;
import static org.junit.Assert.*;
public class AppUpdatesTest {
    @Test public void comparesVersionsNumerically() {
        assertTrue(AppUpdates.version("1.17.0")>AppUpdates.version("1.9.9"));
        assertEquals(-1,AppUpdates.version("windows-1.17.0"));
        assertEquals(-1,AppUpdates.version("1.17.0-beta"));
        assertEquals(-1,AppUpdates.version("1.17.100"));
    }
    @Test public void rejectsUntrustedUpdateRedirects() throws Exception {
        assertTrue(AppUpdates.allowed(new URL("https://github.com/PuroCielo/PuroCielo/releases/download/v1.17.0/PuroCielo.apk")));
        assertTrue(AppUpdates.allowed(new URL("https://release-assets.githubusercontent.com/asset")));
        assertFalse(AppUpdates.allowed(new URL("http://github.com/asset")));
        assertFalse(AppUpdates.allowed(new URL("https://github.com.evil.example/asset")));
        assertFalse(AppUpdates.allowed(new URL("https://user:pass@github.com/asset")));
        assertFalse(AppUpdates.allowed(new URL("https://github.com:1234/asset")));
    }
}
