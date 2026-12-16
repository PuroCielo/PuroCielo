package com.purocielo.player;

import android.content.Context;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=34)
public class PlaybackWidgetTest {
    @Test public void showsCurrentTrackAndPlayState() {
        Context c = RuntimeEnvironment.getApplication();
        PlaybackWidget.update(c,"Northern Lights","Puro",true);
        View v = PlaybackWidget.views(c).apply(c,new FrameLayout(c));
        assertEquals("Northern Lights",((TextView)v.findViewById(R.id.widget_title)).getText().toString());
        assertEquals("Puro",((TextView)v.findViewById(R.id.widget_artist)).getText().toString());
        assertEquals("Пауза",v.findViewById(R.id.widget_toggle).getContentDescription());
        PlaybackWidget.update(c,null,"Открыть плеер",false);
        PlaybackWidget.views(c).reapply(c,v);
        assertEquals("Воспроизвести",v.findViewById(R.id.widget_toggle).getContentDescription());
    }
}
