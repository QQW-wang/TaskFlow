package local.taskflow.mobile;

import android.app.*;
import android.content.*;
import android.os.*;
import android.service.notification.*;
import java.util.concurrent.*;
import org.json.*;

public final class Listener extends NotificationListenerService {
    // FIFO, including bursts. Never overwrite an earlier callback for the same notification ID.
    private static final Executor worker = Executors.newSingleThreadExecutor();
    private static volatile boolean connected;
    private static volatile String lastResult = "";
    private static volatile long lastTime;
    private static long lastBind;
    private static final String QQ = "com.tencent.mobileqq";

    static synchronized void reconnect(Context context) {
        long now = SystemClock.elapsedRealtime();
        if (connected || (lastBind > 0 && now - lastBind < 5000)) return;
        ComponentName component = new ComponentName(context, Listener.class);
        try {
            if (context.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(component)) {
                lastBind = now;
                requestRebind(component);
            }
        } catch (RuntimeException ignored) { report("请在系统设置检查通知使用权"); }
    }

    private static synchronized void report(String result) {
        lastTime = System.currentTimeMillis();
        lastResult = result;
    }

    static synchronized String status() {
        try {
            return new JSONObject().put("connected", connected).put("result", lastResult)
                .put("time", lastTime).toString();
        } catch (JSONException ignored) { return "{}"; }
    }

    @Override public void onListenerConnected() {
        super.onListenerConnected();
        connected = true;
        SharedPreferences state = getSharedPreferences("listener", MODE_PRIVATE);
        long cutoff = Math.max(state.getLong("disconnected", Long.MAX_VALUE),
            System.currentTimeMillis() - 300000L);
        if (cutoff == Long.MAX_VALUE) return;
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active != null) {
                java.util.Arrays.sort(active, java.util.Comparator.comparingLong(StatusBarNotification::getPostTime));
                for (StatusBarNotification post : active)
                    if (post.getPostTime() >= cutoff) onNotificationPosted(post);
            }
            state.edit().remove("disconnected").apply();
        } catch (RuntimeException ignored) { report("已连接，未能补查近期通知"); }
    }

    @Override public void onListenerDisconnected() {
        super.onListenerDisconnected();
        connected = false;
        getSharedPreferences("listener", MODE_PRIVATE).edit()
            .putLong("disconnected", System.currentTimeMillis()).apply();
        reconnect(this);
        Handler retry = new Handler(Looper.getMainLooper());
        Context app = getApplicationContext();
        for (long delay : new long[]{6000L, 20000L, 60000L})
            retry.postDelayed(() -> reconnect(app), delay);
    }

    @Override public void onDestroy() {
        connected = false;
        super.onDestroy();
    }

    private static String field(Bundle extras, String key) {
        CharSequence value = extras.getCharSequence(key);
        return value == null ? "" : value.toString().trim();
    }

    private static Capture header(StatusBarNotification post) {
        Notification n = post.getNotification();
        Bundle extras = n.extras;
        String conversation = field(extras, Notification.EXTRA_CONVERSATION_TITLE);
        // A package-wide summary can mix unauthorized chats. Never guess its source from the body.
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0 && Capture.generic(conversation))
            return null;
        String title = conversation.isEmpty() ? field(extras, Notification.EXTRA_TITLE) : conversation;
        if (title.isEmpty()) title = field(extras, Notification.EXTRA_TITLE_BIG);
        return new Capture(title, post.getPostTime());
    }

    private static void readBody(Bundle extras, Capture batch) {
        Parcelable[] messages = extras.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (messages != null) {
            for (Parcelable parcel : messages) {
                if (!(parcel instanceof Bundle)) continue;
                try {
                    if (Build.VERSION.SDK_INT >= 30) {
                        for (Notification.MessagingStyle.Message message :
                            Notification.MessagingStyle.Message.getMessagesFromBundleArray(new Parcelable[]{parcel})) {
                            if (message.getSenderPerson() != null && message.getText() != null)
                                batch.add(message.getText().toString(), message.getTimestamp());
                        }
                    } else {
                        Bundle msg = (Bundle)parcel;
                        if (msg.get("sender_person") != null || msg.get("sender") != null)
                            batch.add(field(msg, "text"), msg.getLong("time"));
                    }
                } catch (RuntimeException ignored) { /* Continue with the remaining messages. */ }
            }
            if (!batch.texts.isEmpty()) return;
        }
        CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) {
            batch.lines = true;
            for (CharSequence line : lines) if (line != null) batch.add(line.toString(), 0);
            if (!batch.texts.isEmpty()) return;
        }
        String expanded = field(extras, Notification.EXTRA_BIG_TEXT);
        batch.expanded(expanded.isEmpty() ? field(extras, Notification.EXTRA_TEXT) : expanded);
    }

    @Override public void onNotificationPosted(StatusBarNotification post) {
        if (!QQ.equals(post.getPackageName())) return;
        if ((post.getNotification().flags & Notification.FLAG_ONGOING_EVENT) != 0) return;
        worker.execute(() -> {
            try {
                Capture batch = header(post);
                if (batch != null) {
                    report(Database.open(this).transaction(store ->
                        batch.process(store, allowed -> readBody(post.getNotification().extras, allowed))));
                }
            } catch (Exception ignored) {
                // Only expose the outcome. Never log the notification or sender.
                report("本次通知读取失败，请检查正文或手动导入");
            }
        });
    }
}
