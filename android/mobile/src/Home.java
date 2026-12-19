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

    // Accessible only to the single packaged document. No arbitrary SQL, files, URLs or intents.
    public final class Bridge {
        @JavascriptInterface public String request(String path, String method, String json) {
            try {
                JSONObject data = new JSONObject(json);
                Object result = Database.open(Home.this).transaction(store -> store.request(path, method, data));
                if (path.startsWith("/tasks") && !"GET".equals(method)) Alarm.refresh(Home.this);
                return new JSONObject().put("data", result).toString();
            } catch (IllegalArgumentException e) {
                return "{\"error\":" + JSONObject.quote(e.getMessage()) + "}";
            } catch (Exception e) {
                return "{\"error\":\"本机操作失败，请检查输入和可用存储空间\"}";
            }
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

        @JavascriptInterface public String listenerStatus() { return Listener.status(); }

        @JavascriptInterface public void reconnect() {
            runOnUiThread(() -> Listener.reconnect(Home.this));
        }

        @JavascriptInterface public boolean hasAccess() {
            return getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(
                new ComponentName(Home.this, Listener.class));
        }

        @JavascriptInterface public void openAccessSettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(Home.this, "请在系统设置中搜索「通知使用权」", Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    @Override @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle state) {
        super.onCreate(state);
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
        Listener.reconnect(this);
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
