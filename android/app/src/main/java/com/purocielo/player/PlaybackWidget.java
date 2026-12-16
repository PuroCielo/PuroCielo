package com.purocielo.player;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Playback belongs to the existing WebView. A cold tap opens the library. */
public final class PlaybackWidget extends AppWidgetProvider {
    private static String title = "Puro Cielo", artist = "Открыть плеер";
    private static boolean playing;
    private static final String PREFIX = "com.purocielo.player.WIDGET.";

    static void update(Context context, String track, String performer, boolean active) {
        title = track == null || track.isEmpty() ? "Puro Cielo" : track;
        artist = performer == null ? "" : performer;
        playing = active;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, PlaybackWidget.class));
        if (ids.length > 0) manager.updateAppWidget(ids, views(context));
    }

    private static PendingIntent control(Context context, String command, int code) {
        Intent intent = new Intent(context, PlaybackWidget.class).setAction(PREFIX + command);
        return PendingIntent.getBroadcast(context, code, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static RemoteViews views(Context context) {
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.playback_widget);
        v.setTextViewText(R.id.widget_title, title);
        v.setTextViewText(R.id.widget_artist, artist);
        v.setImageViewResource(R.id.widget_toggle, playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        v.setContentDescription(R.id.widget_toggle, playing ? "Пауза" : "Воспроизвести");
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        v.setOnClickPendingIntent(R.id.widget_info, PendingIntent.getActivity(context, 70, open, PendingIntent.FLAG_IMMUTABLE));
        v.setOnClickPendingIntent(R.id.widget_prev, control(context,"prev",71));
        v.setOnClickPendingIntent(R.id.widget_toggle, control(context,"toggle",72));
        v.setOnClickPendingIntent(R.id.widget_next, control(context,"next",73));
        return v;
    }

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        manager.updateAppWidget(ids, views(context));
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null || !action.startsWith(PREFIX)) {
            super.onReceive(context,intent);
            return;
        }
        String command = action.substring(PREFIX.length());
        if (!"prev".equals(command) && !"toggle".equals(command) && !"next".equals(command)) return;
        MainActivity activity = MainActivity.instance;
        if (activity != null && activity.web != null) activity.command(command);
        else context.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }
}
