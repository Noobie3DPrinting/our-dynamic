package com.ourdynamic.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Keeps one connection open to the Dynamic server (/api/events) and shows each alert as a phone
 * notification, so alerts arrive right away even when the app is closed. Android requires a small
 * "Connected" notification while it runs; it can be hidden in the app's notification settings.
 */
public class AlertService extends Service {
    private static final String CH_ALERTS = "alerts";
    private static final String CH_CONN = "connection";
    private static final int ID_CONN = 1;

    private volatile boolean running = false;
    private volatile HttpURLConnection conn;
    private Thread worker;
    private final Object wake = new Object();
    private ConnectivityManager.NetworkCallback netCb;
    private String status = "Connecting…";

    static void start(Context c) {
        Intent i = new Intent(c, AlertService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception ignored) { } // e.g. not allowed from the background right now; the app starts it next time it opens
    }

    static void restart(Context c) { Intent i = new Intent(c, AlertService.class).setAction("restart"); try { c.startService(i); } catch (Exception e) { start(c); } }
    static void refresh(Context c) { Intent i = new Intent(c, AlertService.class).setAction("refresh"); try { c.startService(i); } catch (Exception ignored) { } }

    static boolean canNotify(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        return nm != null && nm.areNotificationsEnabled();
    }

    static void clearAlerts(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        try {
            for (android.service.notification.StatusBarNotification n : nm.getActiveNotifications()) if (n.getId() != ID_CONN) nm.cancel(n.getId());
        } catch (Exception ignored) { }
    }

    private SharedPreferences prefs() { return MainActivity.prefs(this); }
    private String appName() { return prefs().getBoolean("discreet", false) ? prefs().getString("discreetName", "Daily Habits") : "Our Dynamic"; }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel a = new NotificationChannel(CH_ALERTS, "Alerts", NotificationManager.IMPORTANCE_HIGH);
            a.setDescription("Pics, ratings, messages and reminders");
            nm.createNotificationChannel(a);
            NotificationChannel c = new NotificationChannel(CH_CONN, "Connection (can be hidden)", NotificationManager.IMPORTANCE_MIN);
            c.setDescription("Shows while the app stays connected for alerts");
            c.setShowBadge(false);
            nm.createNotificationChannel(c);
        }
        goForeground();
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification.Builder builder(String channel) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, channel) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_stat).setContentIntent(openApp()).setColor(0xFFA0D4B4);
    }

    private void goForeground() {
        Notification n = builder(CH_CONN).setContentTitle(appName()).setContentText(status).setOngoing(true)
            .setPriority(Notification.PRIORITY_MIN).setShowWhen(false).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_CONN, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        else startForeground(ID_CONN, n);
    }

    private void setStatus(String s) {
        if (s.equals(status)) return;
        status = s;
        try { goForeground(); } catch (Exception ignored) { }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        goForeground();
        if (!prefs().getBoolean("alerts", false)) { stopSelf(); return START_NOT_STICKY; }
        String action = intent == null ? null : intent.getAction();
        if ("restart".equals(action)) dropConnection();
        if (!running) {
            running = true;
            worker = new Thread(new Runnable() { @Override public void run() { loop(); } }, "dynamic-alerts");
            worker.start();
            watchNetwork();
        }
        return START_STICKY;
    }

    /** When the phone gets a connection back, reconnect right away instead of waiting. */
    private void watchNetwork() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm == null || netCb != null) return;
        netCb = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) { synchronized (wake) { wake.notifyAll(); } }
        };
        try { cm.registerDefaultNetworkCallback(netCb); } catch (Exception ignored) { netCb = null; }
    }

    private void dropConnection() {
        HttpURLConnection c = conn;
        if (c != null) try { c.disconnect(); } catch (Exception ignored) { }
        synchronized (wake) { wake.notifyAll(); }
    }

    private void loop() {
        long delay = 2000;
        while (running) {
            long started = System.currentTimeMillis();
            try {
                listen();
            } catch (Exception e) {
                // dropped or couldn't connect (Tailscale off, no signal, server restarting)
            }
            if (!running) break;
            setStatus("Waiting for connection…");
            if (System.currentTimeMillis() - started > 60000) delay = 2000; // it had been working; retry quickly
            synchronized (wake) { try { wake.wait(delay); } catch (InterruptedException e) { break; } }
            delay = Math.min(delay * 2, 60000);
        }
    }

    private void listen() throws Exception {
        String token = prefs().getString("token", ""), base = MainActivity.server(this);
        if (token.isEmpty() || base.isEmpty()) throw new Exception("not signed in yet");
        URL u = new URL(base + "api/events?token=" + java.net.URLEncoder.encode(token, "UTF-8"));
        HttpURLConnection c = (HttpURLConnection) u.openConnection();
        conn = c;
        c.setConnectTimeout(15000);
        c.setReadTimeout(70000); // the server sends a keep-alive every 25 seconds
        c.setRequestProperty("Accept", "text/event-stream");
        long last = prefs().getLong("lastId", 0);
        if (last > 0) c.setRequestProperty("Last-Event-ID", String.valueOf(last));
        try {
            if (c.getResponseCode() != 200) throw new Exception("HTTP " + c.getResponseCode());
            setStatus("Connected for alerts");
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            String line, id = null;
            StringBuilder data = new StringBuilder();
            while (running && (line = r.readLine()) != null) {
                if (line.length() == 0) {
                    if (data.length() > 0) show(id, data.toString());
                    id = null;
                    data.setLength(0);
                } else if (line.startsWith("id:")) id = line.substring(3).trim();
                else if (line.startsWith("data:")) data.append(line.substring(5).trim());
            }
        } finally {
            conn = null;
            c.disconnect();
        }
    }

    private void show(String id, String json) {
        long n = 0;
        try { n = Long.parseLong(id); } catch (Exception ignored) { }
        if (n > 0) {
            if (n <= prefs().getLong("lastId", 0)) return; // already shown
            prefs().edit().putLong("lastId", n).apply();
        }
        String title = appName(), body = "You have a new update";
        try {
            JSONObject o = new JSONObject(json);
            title = o.optString("title", title);
            body = o.optString("body", body);
        } catch (Exception ignored) { }
        Notification note = builder(CH_ALERTS).setContentTitle(title).setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true).setPriority(Notification.PRIORITY_HIGH)
            .setDefaults(Notification.DEFAULT_ALL).setWhen(System.currentTimeMillis()).setShowWhen(true).build();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.notify((int) (n % 1000000) + 10, note);
    }

    @Override
    public void onDestroy() {
        running = false;
        dropConnection();
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (cm != null && netCb != null) try { cm.unregisterNetworkCallback(netCb); } catch (Exception ignored) { }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
