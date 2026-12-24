package local.taskflow.mobile;

import android.content.*;
import java.util.concurrent.*;
import javax.net.ssl.SSLException;
import org.json.*;
import static local.taskflow.mobile.Store.check;

/** Networking runs off the WebView bridge and outside SQLite transactions. */
final class WorkspaceSync {
    private static final Executor worker = Executors.newSingleThreadExecutor();
    private static volatile boolean busy;
    private static volatile String error = "";
    private static volatile JSONArray conflicts = new JSONArray();

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("workspace-sync", Context.MODE_PRIVATE);
    }

    static void checkVersion(Context context, long expected) {
        check(expected == prefs(context).getLong("revision", 0), "电脑已同步新内容，请保留草稿并重新打开最新记录");
    }

    static synchronized String status(Context context) {
        SharedPreferences p = prefs(context);
        try {
            return new JSONObject().put("busy", busy).put("error", error)
                .put("paired", p.contains("peer")).put("account", p.getString("account", ""))
                .put("auto", p.getBoolean("auto", false)).put("last", p.getLong("last", 0))
                .put("revision", p.getLong("revision", 0)).put("conflicts", conflicts).toString();
        } catch (JSONException e) { return "{}"; }
    }

    static synchronized void command(Context context, String action, String input) {
        if (busy) return;
        Context app = context.getApplicationContext();
        busy = true;
        error = "";
        worker.execute(() -> {
            SharedPreferences p = prefs(app);
            try {
                if ("forget".equals(action)) {
                    // Keep the common baseline bound to its original account, even after revocation.
                    p.edit().remove("peer").remove("account").remove("auto").apply();
                    conflicts = new JSONArray();
                } else if ("pair".equals(action)) {
                    SyncPeer invite = new SyncPeer(input);
                    check(invite.workspace.equals(p.getString("workspace", invite.workspace)),
                        "这台手机已同步过其他账号，请使用原电脑账号");
                    JSONObject response = invite.post(true, new JSONObject());
                    String paired = invite.paired(response);
                    new SyncPeer(paired);
                    p.edit().putString("peer", paired).putString("account", response.getString("account"))
                        .putBoolean("auto", false).apply();
                    conflicts = new JSONArray();
                } else if ("auto".equals(action) && p.contains("peer") && p.contains("last")) {
                    p.edit().putBoolean("auto", "on".equals(input)).apply();
                } else if ("run".equals(action) && p.contains("peer")) {
                    run(app, p, new JSONObject(input));
                }
            } catch (SSLException e) {
                error = "无法验证电脑证书，请检查时间并重新配对";
            } catch (IllegalArgumentException e) {
                error = e.getMessage();
            } catch (java.io.IOException e) {
                error = "电脑未连接。请检查同一 Wi-Fi 和 start-phone.cmd，本机可继续使用";
            } catch (Exception e) {
                error = "同步未完成，请检查两端版本与可用存储空间";
            } finally { busy = false; }
        });
    }

    private static void run(Context app, SharedPreferences p, JSONObject choices) throws Exception {
        SyncPeer peer = new SyncPeer(p.getString("peer", ""));
        check(p.edit().putString("workspace", peer.workspace).commit(), "无法保存账号关联");
        Database db = Database.open(app);
        JSONArray sent = db.transaction(SyncData::changes);
        JSONObject result = peer.post(false, new JSONObject().put("changes", sent)
            .put("choices", choices).put("cursor", p.getString("cursor", null)));
        if (result.has("conflicts")) {
            conflicts = result.getJSONArray("conflicts");
            return;
        }
        conflicts = new JSONArray();
        // Publish a changed baseline before another WebView write can use a stale editor.
        synchronized (WorkspaceSync.class) {
            SharedPreferences.Editor edit = p.edit();
            if (!result.optBoolean("unchanged")) {
                String cursor = result.getString("cursor");
                boolean ok = db.transaction(store -> SyncData.apply(store, sent, result.getJSONArray("records")));
                check(ok, "同步期间本机有新修改，请再次同步");
                edit.putString("cursor", cursor).putLong("revision", p.getLong("revision", 0) + 1);
                Alarm.refresh(app);
            }
            edit.putLong("last", System.currentTimeMillis()).apply();
        }
    }
}
