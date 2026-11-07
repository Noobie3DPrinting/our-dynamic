package com.ourdynamic.app;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Scanner;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Our Dynamic for Android.
 *
 * Opens your Our Dynamic server (the address is asked for the first time) in a full-screen window, lets the photo buttons use the camera
 * or gallery, and runs AlertService so alerts arrive even when the app is closed (Chrome push can't
 * reach an app, so the app keeps its own connection instead).
 */
public class MainActivity extends Activity {
    /** The server address with a trailing slash, or "" before setup. */
    static String server(Context c) { String s = prefs(c).getString("server", ""); return s.isEmpty() ? "" : s + "/"; }
    private boolean onSetup = false;
    private static final int REQ_FILE = 1;
    private static final int REQ_NOTIFY = 2;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private Uri captureUri;
    private boolean showingOffline = false;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("dynamic", MODE_PRIVATE); }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.parseColor("#242424"));
        getWindow().setNavigationBarColor(Color.parseColor("#242424"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#242424"));
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // photos picked from the camera/gallery
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setUserAgentString(s.getUserAgentString() + " OurDynamic/Android");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame() && !onSetup) showOffline();
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                android.webkit.CookieManager.getInstance().flush();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String u = req.getUrl().toString();
                if (onSetup) return true;
                if (u.startsWith(server(MainActivity.this)) || u.startsWith("data:")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, req.getUrl())); } catch (Exception ignored) { }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                return openChooser(params);
            }
        });

        web.addJavascriptInterface(new Bridge(), "DynAndroid");

        if (server(this).isEmpty()) showSetup(null);
        else if (state != null) web.restoreState(state);
        else web.loadUrl(server(this));

        if (prefs(this).getBoolean("alerts", false)) AlertService.start(this);
    }

    private void showOffline() {
        showingOffline = true;
        String html = "<html><head><meta name=viewport content='width=device-width,initial-scale=1'><style>"
            + "body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#242424;color:#eee;font-family:sans-serif;text-align:center}"
            + "div{padding:24px}h2{font-weight:600;margin:0 0 10px}p{color:#bbb;line-height:1.45;margin:0 0 22px}"
            + "button{background:#A0D4B4;color:#16241b;border:0;border-radius:12px;padding:14px 30px;font-size:17px;font-weight:600}</style></head>"
            + "<body><div><h2>Can't connect</h2><p>Check that Tailscale is on, then try again.</p>"
            + "<button onclick='DynAndroid.retry()'>Try again</button><p style='margin-top:22px'><a style='color:#A0D4B4' href='#' onclick='DynAndroid.changeServer();return false'>Change server address</a></p></div></body></html>";
        web.loadDataWithBaseURL("data:offline", html, "text/html", "utf-8", null);
    }

    /** First launch (or "Change server address"): ask where the server is. */
    private void showSetup(String error) {
        onSetup = true; showingOffline = false;
        String html;
        try { InputStream in = getAssets().open("setup.html"); Scanner sc = new Scanner(in, "UTF-8").useDelimiter("\\A"); html = sc.hasNext() ? sc.next() : ""; in.close(); }
        catch (Exception e) { html = "<p>Setup page missing</p>"; }
        String cur = prefs(this).getString("server", "");
        html = html.replace("__ERROR__", error == null ? "" : error.replace("<", "&lt;")).replace("__CURRENT__", cur.replace("\"", "&quot;"));
        web.loadDataWithBaseURL("https://setup.invalid/", html, "text/html", "utf-8", null);
    }
    private static String js(String s) { return "'" + (s == null ? "" : s.replace("\\", "\\\\").replace("'", "\\'")) + "'"; }

    /** Camera for "take a photo" buttons; gallery or camera for the others. */
    private boolean openChooser(WebChromeClient.FileChooserParams params) {
        String[] types = params.getAcceptTypes();
        boolean image = types == null || types.length == 0 || types[0].length() == 0 || types[0].startsWith("image");
        Intent camera = null;
        if (image) {
            captureUri = CaptureProvider.newPhoto(this);
            camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            camera.putExtra(MediaStore.EXTRA_OUTPUT, captureUri);
            camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        pick.setType(image ? "image/*" : (types != null && types.length > 0 && types[0].contains("json") ? "application/json" : "*/*"));
        Intent go;
        if (camera != null && params.isCaptureEnabled()) go = camera;
        else {
            go = Intent.createChooser(pick, image ? "Add a photo" : "Choose a file");
            if (camera != null) go.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { camera });
        }
        try {
            startActivityForResult(go, REQ_FILE);
            return true;
        } catch (Exception e) {
            if (go == camera) { // no camera app: fall back to the gallery
                try { startActivityForResult(pick, REQ_FILE); return true; } catch (Exception ignored) { }
            }
            fileCallback = null;
            return false;
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != REQ_FILE || fileCallback == null) return;
        Uri[] picked = null;
        if (result == RESULT_OK) {
            if (data != null && data.getData() != null) picked = new Uri[] { data.getData() };
            else if (captureUri != null && CaptureProvider.hasPhoto(this, captureUri)) picked = new Uri[] { captureUri };
        }
        fileCallback.onReceiveValue(picked);
        fileCallback = null;
    }

    /** What the Dynamic page can ask the app to do. */
    private class Bridge {
        @JavascriptInterface
        public void setRole(String role) {
            if (!"dom".equals(role) && !"sub".equals(role)) return;
            String old = prefs(MainActivity.this).getString("role", "");
            prefs(MainActivity.this).edit().putString("role", role).apply();
            if (!old.equals(role) && prefs(MainActivity.this).getBoolean("alerts", false)) AlertService.restart(MainActivity.this);
        }

        @JavascriptInterface
        public void setDiscreet(boolean on, String name) {
            SharedPreferences p = prefs(MainActivity.this);
            boolean was = p.getBoolean("discreet", false);
            p.edit().putBoolean("discreet", on).putString("discreetName", name == null || name.length() == 0 ? "Daily Habits" : name).apply();
            if (was != on) {
                PackageManager pm = getPackageManager();
                pm.setComponentEnabledSetting(new ComponentName(MainActivity.this, getPackageName() + ".Discreet"),
                    on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
                pm.setComponentEnabledSetting(new ComponentName(MainActivity.this, getPackageName() + ".Normal"),
                    on ? PackageManager.COMPONENT_ENABLED_STATE_DISABLED : PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            }
            if (p.getBoolean("alerts", false)) AlertService.refresh(MainActivity.this);
        }

        @JavascriptInterface
        public boolean alertsOn() {
            return prefs(MainActivity.this).getBoolean("alerts", false) && AlertService.canNotify(MainActivity.this);
        }

        @JavascriptInterface
        public void enableAlerts(String role) {
            setRole(role);
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[] { "android.permission.POST_NOTIFICATIONS" }, REQ_NOTIFY);
                    } else alertsAllowed(AlertService.canNotify(MainActivity.this));
                }
            });
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(new Runnable() {
                @Override public void run() { showingOffline = false; web.loadUrl(server(MainActivity.this)); }
            });
        }

        /** The page hands over a sign-in token so alerts can be received while the app is closed. */
        @JavascriptInterface
        public void setToken(String token) {
            prefs(MainActivity.this).edit().putString("token", token == null ? "" : token).apply();
            if (prefs(MainActivity.this).getBoolean("alerts", false)) AlertService.restart(MainActivity.this);
        }

        @JavascriptInterface
        public void changeServer() { runOnUiThread(new Runnable() { @Override public void run() { showSetup(null); } }); }

        @JavascriptInterface
        public void setServer(final String raw) {
            new Thread(new Runnable() { @Override public void run() {
                String url = raw == null ? "" : raw.trim();
                while (url.endsWith("/")) url = url.substring(0, url.length() - 1);
                if (!url.isEmpty() && !url.matches("(?i)^https?://.*")) url = "http://" + url;
                String err = null;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(url + "/healthz").openConnection();
                    c.setConnectTimeout(8000); c.setReadTimeout(8000);
                    int code = c.getResponseCode(); c.disconnect();
                    if (code != 200) err = "That address answered, but it doesn't look like Our Dynamic (" + code + ").";
                } catch (Exception e) { err = "Couldn't reach " + url + ". Check the address, and that Tailscale is on if you're away from home."; }
                final String fUrl = url, fErr = err;
                runOnUiThread(new Runnable() { @Override public void run() {
                    if (fErr != null) { web.evaluateJavascript("window.showErr && showErr(" + js(fErr) + ")", null); return; }
                    String old = prefs(MainActivity.this).getString("server", "");
                    android.content.SharedPreferences.Editor ed = prefs(MainActivity.this).edit().putString("server", fUrl);
                    if (!old.equals(fUrl)) ed.putString("token", "");
                    ed.apply();
                    onSetup = false; web.clearHistory(); web.loadUrl(fUrl + "/");
                } });
            } }).start();
        }
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] perms, int[] results) {
        if (request == REQ_NOTIFY) alertsAllowed(results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
    }

    private void alertsAllowed(boolean ok) {
        prefs(this).edit().putBoolean("alerts", ok).apply();
        if (ok) {
            AlertService.start(this);
            askToStayConnected();
        }
        web.evaluateJavascript("window.dynAlertsResult && window.dynAlertsResult(" + ok + ")", null);
    }

    /** Ask Android once not to put the alert connection to sleep (otherwise alerts can lag when the phone is idle). */
    private void askToStayConnected() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return;
        if (prefs(this).getBoolean("askedBattery", false)) return;
        prefs(this).edit().putBoolean("askedBattery", true).apply();
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
        } catch (Exception ignored) { }
    }

    @Override
    public void onBackPressed() {
        if (onSetup && !server(this).isEmpty()) { onSetup = false; web.loadUrl(server(this)); }
        else if (!onSetup && web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        if (!onSetup && !showingOffline) web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (showingOffline) { showingOffline = false; web.loadUrl(server(this)); }
        AlertService.clearAlerts(this);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }
}
