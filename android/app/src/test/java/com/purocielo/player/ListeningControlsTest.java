package com.purocielo.player;

import android.content.Intent;
import android.content.pm.ShortcutManager;
import android.media.AudioDeviceInfo;
import android.view.KeyEvent;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class ListeningControlsTest {
    @Test public void detectsHeadphones() {
        assertTrue(ListeningControls.bluetooth(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP));
        assertTrue(ListeningControls.bluetooth(AudioDeviceInfo.TYPE_BLE_HEADSET));
        assertFalse(ListeningControls.bluetooth(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER));
    }
    @Test public void shortcutsAndKeysAreOptIn() {
        try (var controller=Robolectric.buildActivity(MainActivity.class).create()) {
            MainActivity a=controller.get();
            ListeningControls controls=new ListeningControls(a);
            KeyEvent down=new KeyEvent(KeyEvent.ACTION_DOWN,KeyEvent.KEYCODE_VOLUME_UP);
            assertFalse(controls.dispatch(down));
            controls.enable(true);
            assertTrue(controls.dispatch(down));
            controls.cancel();
            assertFalse(controls.dispatch(new KeyEvent(KeyEvent.ACTION_DOWN,KeyEvent.KEYCODE_BACK)));
            controls.ready();
            Intent open=new Intent().putExtra("puroPage","search");
            controls.open(open);
            assertFalse(open.hasExtra("puroPage"));
            Intent other=new Intent().putExtra("puroPage","other");
            controls.open(other);
            assertTrue(other.hasExtra("puroPage"));
            controls.close();
        }
    }
}
