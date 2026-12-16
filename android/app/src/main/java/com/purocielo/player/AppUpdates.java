package com.purocielo.player;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;

/** Only official, checksum-verified release APKs. Android confirms installation. */
final class AppUpdates {
    interface Reply { void send(JSONObject value); }
    private final Activity activity;
    private JSONObject latest;
    private boolean downloading;
    AppUpdates(Activity activity) { this.activity = activity; }
    static int version(String v) {
        if (!v.matches("[0-9]{1,3}\\.[0-9]{1,2}\\.[0-9]{1,2}")) return -1;
        String[] parts = v.split("\\.");
        return Integer.parseInt(parts[0]) * 10000 + Integer.parseInt(parts[1]) * 100 + Integer.parseInt(parts[2]);
    }
    // GET_SIGNATURES is available on API 26+ and this app uses a single fixed signer.
    static boolean sameSigner(Signature[] installed, Signature[] candidate) {
        return installed != null && candidate != null && installed.length == 1
                && candidate.length == 1 && installed[0] != null && installed[0].equals(candidate[0]);
    }
    static boolean allowed(URL url) {
        String h = url.getHost();
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null && (url.getPort() == -1 || url.getPort() == 443)
            && (h.equals("api.github.com") || h.equals("github.com") || h.equals("release-assets.githubusercontent.com") || h.equals("objects.githubusercontent.com"));
    }
    static HttpURLConnection connect(String raw) throws Exception {
        URL url = new URL(raw);
        for (int i = 0; i < 6; i++) {
            if (!allowed(url)) throw new IOException("Недопустимый адрес обновления");
            HttpURLConnection c = (HttpURLConnection) url.openConnection();
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(20000); c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "PuroCielo-Android");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) { String next=c.getHeaderField("Location");c.disconnect();if(next==null)throw new IOException("Нет адреса загрузки");url=new URL(url,next);continue; }
            if (code != 200) { c.disconnect(); throw new IOException("Сервис обновлений недоступен (" + code + ")"); }
            return c;
        }
        throw new IOException("Слишком много перенаправлений");
    }
    static JSONObject error(Exception e) { JSONObject r=new JSONObject();try {r.put("error",e.getMessage()==null ? "Обновление недоступно" : e.getMessage());}catch(Exception ignored){}return r; }
    void check(Reply reply) { new Thread(() -> {
        try {
            HttpURLConnection c=connect("https://api.github.com/repos/PuroCielo/PuroCielo/releases?per_page=30");
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()) { byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>2000000)throw new IOException("Слишком большой ответ");out.write(b,0,n);} }finally{c.disconnect();}
            JSONArray releases=new JSONArray(out.toString("UTF-8"));
            int current=version(activity.getPackageManager().getPackageInfo(activity.getPackageName(),0).versionName), best=current;
            JSONObject found=null;
            for(int i=0;i<releases.length();i++) {
                JSONObject release=releases.getJSONObject(i);String tag=release.optString("tag_name");
                if(release.optBoolean("draft")||release.optBoolean("prerelease")||!tag.startsWith("v"))continue;
                String v=tag.substring(1);int code=version(v);if(code<=best)continue;
                JSONArray assets=release.getJSONArray("assets");
                for(int j=0;j<assets.length();j++) {
                    JSONObject a=assets.getJSONObject(j);String url=a.optString("browser_download_url"),digest=a.optString("digest");long size=a.optLong("size");
                    if(!a.optString("name").endsWith(".apk") || !url.startsWith("https://github.com/PuroCielo/PuroCielo/releases/download/"+tag+"/") || !digest.matches("sha256:[a-f0-9]{64}") || size<=0 || size>100*1024*1024)continue;
                    found=new JSONObject().put("version",v).put("notes",release.optString("body")).put("url",url).put("digest",digest.substring(7)).put("size",size);best=code;break;
                }
            }
            synchronized(this){latest=found;}
            reply.send(found==null?new JSONObject().put("current",true):new JSONObject().put("version",found.getString("version")).put("notes",found.getString("notes")));
        }catch(Exception e){reply.send(error(e));}
    },"puro-update-check").start(); }
    void install(Reply reply) {
        final JSONObject release;
        synchronized(this) { if(downloading || latest==null){reply.send(error(new IOException("Сначала проверьте обновления или дождитесь загрузки")));return;}release=latest;downloading=true; }
        new Thread(() -> {
            File partial=null;
            try {
                if(!activity.getPackageManager().canRequestPackageInstalls()) {
                    activity.runOnUiThread(() -> activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName()))));
                    throw new IOException("Разрешите установку обновлений для Puro Cielo, вернитесь и нажмите «Повторить»");
                }
                File dir=new File(activity.getCacheDir(),"updates");if(!dir.exists()&&!dir.mkdirs())throw new IOException("Не удалось создать папку обновления");
                partial=new File(dir,"update.partial");File apk=new File(dir,"PuroCielo.apk");
                MessageDigest hash=MessageDigest.getInstance("SHA-256");long size=0,expected=release.getLong("size");
                HttpURLConnection c=connect(release.getString("url"));
                try(InputStream in=c.getInputStream();FileOutputStream out=new FileOutputStream(partial)) {byte[] b=new byte[65536];int n;while((n=in.read(b))!=-1){size+=n;if(size>expected)throw new IOException("Неверный размер обновления");hash.update(b,0,n);out.write(b,0,n);}}finally{c.disconnect();}
                StringBuilder hex=new StringBuilder();for(byte b:hash.digest())hex.append(String.format("%02x",b&255));
                if(size!=expected||!hex.toString().equals(release.getString("digest")))throw new IOException("Проверка обновления не пройдена");
                PackageManager pm=activity.getPackageManager();
                PackageInfo installed=pm.getPackageInfo(activity.getPackageName(),PackageManager.GET_SIGNATURES);
                PackageInfo info=pm.getPackageArchiveInfo(partial.getAbsolutePath(),PackageManager.GET_SIGNATURES);
                if(info==null||!activity.getPackageName().equals(info.packageName)||!release.getString("version").equals(info.versionName))throw new IOException("Неверный пакет обновления");
                if(info.versionCode<=installed.versionCode)throw new IOException("Версия обновления не новее установленной");
                if(!sameSigner(installed.signatures,info.signatures))throw new IOException("Подпись APK отличается. Установка остановлена. Сохраните резервную копию и исходные треки.");
                if(apk.exists()&&!apk.delete())throw new IOException("Не удалось заменить установщик");
                if(!partial.renameTo(apk))throw new IOException("Не удалось сохранить обновление");
                Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",apk);
                activity.runOnUiThread(() -> {try {activity.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));reply.send(new JSONObject().put("ok",true));}catch(Exception e){reply.send(error(e));}});
            }catch(Exception e){reply.send(error(e));}finally{if(partial!=null)partial.delete();synchronized(this){downloading=false;}}
        },"puro-update-download").start();
    }
}
