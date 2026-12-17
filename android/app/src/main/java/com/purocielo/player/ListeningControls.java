package com.purocielo.player;

import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.view.KeyEvent;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

final class ListeningControls extends AudioDeviceCallback {
    private final MainActivity owner;
    private final AudioManager audio;
    private boolean ready, enabled, held;
    private int key;
    private String previous="";
    private final Runnable skip;
    ListeningControls(MainActivity activity) {
        owner=activity;
        audio=owner.getSystemService(AudioManager.class);
        skip=()->{if(key!=0){held=true;owner.command(key==KeyEvent.KEYCODE_VOLUME_UP?"next":"prev");}};
    }
    void start(){
        if(audio!=null)audio.registerAudioDeviceCallback(this,owner.ui);
        ShortcutManager manager=owner.getSystemService(ShortcutManager.class);
        if(manager==null)return;
        List<ShortcutInfo> items=new ArrayList<>();
        String[] ids={"search","liked","library/playlists"};
        String[] titles={"Поиск","Избранное","Плейлисты"};
        int[] icons={android.R.drawable.ic_menu_search,android.R.drawable.btn_star_big_on,android.R.drawable.ic_menu_agenda};
        for(int i=0;i<ids.length && i<manager.getMaxShortcutCountPerActivity();i++){
            Intent action=new Intent(owner,MainActivity.class).setAction(Intent.ACTION_VIEW).putExtra("puroPage",ids[i]);
            items.add(new ShortcutInfo.Builder(owner,ids[i]).setShortLabel(titles[i]).setIcon(Icon.createWithResource(owner,icons[i])).setIntent(action).build());
        }
        try{manager.setDynamicShortcuts(items);}catch(IllegalStateException ignored){}
    }
    void open(Intent intent){
        if(!ready||intent==null)return;
        String page=intent.getStringExtra("puroPage");
        if("search".equals(page)||"liked".equals(page)||"library/playlists".equals(page)){
            owner.web.evaluateJavascript("location.hash="+JSONObject.quote("#/"+page),null);
            intent.removeExtra("puroPage");
        }
    }
    void ready(){ready=true;open(owner.getIntent());report(false);}
    @Override public void onAudioDevicesAdded(AudioDeviceInfo[] added){report(true);}
    @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removed){report(false);}
    static boolean bluetooth(int type){return type==AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || type==AudioDeviceInfo.TYPE_BLE_HEADSET || type==AudioDeviceInfo.TYPE_HEARING_AID;}
    void report(boolean added){
        if(!ready||audio==null||owner.isDestroyed())return;
        String id="",name="";boolean bt=false;
        for(AudioDeviceInfo d:audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)){
            int type=d.getType();
            if(!bluetooth(type)&&type!=AudioDeviceInfo.TYPE_WIRED_HEADSET&&type!=AudioDeviceInfo.TYPE_WIRED_HEADPHONES&&type!=AudioDeviceInfo.TYPE_USB_HEADSET)continue;
            name=String.valueOf(d.getProductName());
            String address=android.os.Build.VERSION.SDK_INT>=28?d.getAddress():"";
            id=type+"-"+Integer.toHexString((name+"|"+address).hashCode());
            bt=bluetooth(type);
            if(bt)break;
        }
        boolean resume=added&&bt&&!id.equals(previous);
        previous=id;
        owner.web.evaluateJavascript("window.__puroOutput&&window.__puroOutput("+JSONObject.quote(id)+","+JSONObject.quote(name)+","+resume+")",null);
    }
    void enable(boolean value){enabled=value;if(!value)cancel();}
    void cancel(){owner.ui.removeCallbacks(skip);key=0;held=false;}
    boolean dispatch(KeyEvent e){
        int k=e.getKeyCode();
        if(!enabled || (k!=KeyEvent.KEYCODE_VOLUME_DOWN && k!=KeyEvent.KEYCODE_VOLUME_UP))return false;
        if(e.getAction()==KeyEvent.ACTION_DOWN){
            if(e.getRepeatCount()==0){cancel();key=k;owner.ui.postDelayed(skip,550);}
            return true;
        }
        if(e.getAction()!=KeyEvent.ACTION_UP || key!=k)return false;
        if(!held&&!e.isCanceled()&&audio!=null)audio.adjustStreamVolume(AudioManager.STREAM_MUSIC,
            k==KeyEvent.KEYCODE_VOLUME_UP?AudioManager.ADJUST_RAISE:AudioManager.ADJUST_LOWER,AudioManager.FLAG_SHOW_UI);
        cancel();return true;
    }
    void close(){ready=false;cancel();if(audio!=null)audio.unregisterAudioDeviceCallback(this);}
}
