package local.taskflow.mobile;

import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

public final class Home extends Activity {
    private WebView web;
    private volatile String shortcut = "";

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        shortcut = intent.getAction();
    }
    private final BackupFiles files = new BackupFiles(this);

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        files.complete(web, code, result, data);
    }

    // Accessible only to the single packaged document. No arbitrary SQL, files, URLs or intents.
    public final class Bridge {
        @JavascriptInterface public String takeShortcut() {
            String action = shortcut;
            shortcut = "";
            return action == null ? "" : action;
        }
        @JavascriptInterface public String request(String path, String method, String json) {
            try {
                JSONObject data = new JSONObject(json);
                Object result;
                synchronized (WorkspaceSync.class) {
                    boolean restoring = path.equals("/backups/restore") && method.equals("POST");
                    if (restoring) WorkspaceSync.beforeRestore();
                    if (data.has("_revision")) {
                        WorkspaceSync.checkVersion(Home.this, data.getLong("_revision"));
                        data.remove("_revision");
                    }
                    result = Database.open(Home.this).transaction(store -> store.request(path, method, data));
                    if (restoring) {
                        WorkspaceSync.restored(Home.this);
                        Alarm.refresh(Home.this);
                    }
                }
                if ((path.startsWith("/tasks") || path.startsWith("/qq/")) && !"GET".equals(method)) Alarm.refresh(Home.this);
                return new JSONObject().put("data", result).toString();
            } catch (IllegalArgumentException e) {
                return "{\"error\":" + JSONObject.quote(e.getMessage()) + "}";
            } catch (Exception e) {
                return "{\"error\":\"本机操作失败，请检查输入和可用存储空间\"}";
            }
        }

        @JavascriptInterface public int overdueInterval() { return Alarm.repeatInterval(Home.this); }
        @JavascriptInterface public void setOverdueInterval(int minutes) {
            if (minutes != 0 && minutes != 15 && minutes != 30 && minutes != 60) return;
            getSharedPreferences("reminders", MODE_PRIVATE).edit().putInt("interval", minutes).apply();
            Alarm.refresh(Home.this);
        }
        @JavascriptInterface public boolean remindersEnabled() { return Alarm.enabled(Home.this); }

        @JavascriptInterface public void manageReminders() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && !getSystemService(NotificationManager.class).areNotificationsEnabled()
                    && !getPreferences(MODE_PRIVATE).getBoolean("requested", false)) {
                    getPreferences(MODE_PRIVATE).edit().putBoolean("requested", true).apply();
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 1);
                    return;
                }
                try {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(Home.this, "请在系统设置中管理 TaskFlow 的通知", Toast.LENGTH_LONG).show();
                }
            });
        }

        @JavascriptInterface public String listenerStatus() { return Listener.status(Home.this); }
        @JavascriptInterface public String listenerDiagnostic(boolean enable) {
            return Listener.diagnose(Home.this, enable);
        }

        @JavascriptInterface public void retryListener() { Listener.retry(Home.this); }

        @JavascriptInterface public String syncStatus() { return WorkspaceSync.status(Home.this); }

        @JavascriptInterface public String backupStatus() { return AutoBackup.status(Home.this); }

        @JavascriptInterface public void backupCommand(String action, String input) {
            AutoBackup.command(Home.this,action,input);
        }

        @JavascriptInterface public void backupFile(String kind, String content) {
            runOnUiThread(() -> files.open(web, kind, content));
        }

        @JavascriptInterface public void syncCommand(String action, String input) {
            WorkspaceSync.command(Home.this, action, input);
        }

        @JavascriptInterface public String repairListener() {
            Listener.connect(Home.this, true);
            return Listener.status(Home.this);
        }

        @JavascriptInterface public void openAppSettings() {
            runOnUiThread(() -> {
                if (!openSettings(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package", getPackageName(), null))))
                    Toast.makeText(Home.this, "请长按 TaskFlow 图标，打开应用信息", Toast.LENGTH_LONG).show();
            });
        }

        @JavascriptInterface public void openAccessSettings() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 30) {
                    String component = new ComponentName(Home.this, Listener.class).flattenToString();
                    if (openSettings(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                        .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, component))) return;
                }
                if (!openSettings(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)))
                    Toast.makeText(Home.this, "请在系统设置中搜索「通知使用权」", Toast.LENGTH_LONG).show();
            });
        }

        private boolean openSettings(Intent intent) {
            try {
                startActivity(intent);
                return true;
            } catch (ActivityNotFoundException | SecurityException e) { return false; }
        }
    }

    @Override @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle state) {
        super.onCreate(state);
        shortcut = getIntent().getAction();
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "TaskFlowMobile");
        try (InputStream in = getAssets().open("mobile.html");
             ByteArrayOutputStream page = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int size;
            while ((size = in.read(buffer)) != -1) page.write(buffer, 0, size);
            web.loadDataWithBaseURL("https://appassets.androidplatform.net/",
                page.toString(StandardCharsets.UTF_8.name()), "text/html", "utf-8", null);
        } catch (IOException e) {
            Toast.makeText(this, "无法读取应用资源，请重新安装完整的 APK", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
    }

    private void back() {
        web.evaluateJavascript("window.taskFlowBack && window.taskFlowBack()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override public void onBackPressed() { back(); }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        Listener.connect(this, false);
        Alarm.refresh(this);
        web.evaluateJavascript("window.dispatchEvent(new Event('taskflow-resume'))", null);
    }

    @Override protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        ((ViewGroup)web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
