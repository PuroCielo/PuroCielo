package com.purocielo.player;
import java.net.URL;
import android.content.pm.Signature;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.junit.Test;
import static org.junit.Assert.*;
@RunWith(RobolectricTestRunner.class)
public class AppUpdatesTest {
    @Test public void rejectsDifferentOrMissingSigner() {
        Signature[] original={new Signature(new byte[]{1,2})};
        assertTrue(AppUpdates.sameSigner(original,new Signature[]{new Signature(new byte[]{1,2})}));
        assertFalse(AppUpdates.sameSigner(original,new Signature[]{new Signature(new byte[]{3})}));
        assertFalse(AppUpdates.sameSigner(original,null));
        assertFalse(AppUpdates.sameSigner(null,original));
        assertFalse(AppUpdates.sameSigner(original,new Signature[0]));
    }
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
