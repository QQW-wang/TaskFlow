package local.taskflow.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.service.notification.*;
import java.util.concurrent.*;
import org.json.*;

public final class Listener extends NotificationListenerService {
    // FIFO, including bursts. Never overwrite an earlier callback for the same notification ID.
    private static final Executor worker = Executors.newSingleThreadExecutor();
    private static final ListenerLink link = new ListenerLink();
    private static final Capture.Probe probe = new Capture.Probe();
    private static volatile String lastResult = "";
    private static volatile long lastTime;
    private static final String QQ = "com.tencent.mobileqq";

    static boolean authorized(Context context) {
        return context.getSystemService(NotificationManager.class)
            .isNotificationListenerAccessGranted(new ComponentName(context, Listener.class));
    }

    static void connect(Context context, boolean repair) {
        Context app = context.getApplicationContext();
        link.start(new ListenerLink.Platform() {
            @Override public boolean granted() { return authorized(app); }
            @Override public void later(Runnable callback, int delayMs) {
                new Handler(Looper.getMainLooper()).postDelayed(callback, delayMs);
            }
            @Override public void bind(boolean reset) {
                ComponentName component = new ComponentName(app, Listener.class);
                if (reset) resetBinding(app, component);
                requestRebind(component);
            }
        }, repair);
    }

    static void retry(Context context) {
        synchronized (link) {
            if (link.canRetry()) connect(context, false);
        }
    }

    // Explicit repair only, after checking the grant. Never change the user's permission.
    private static void resetBinding(Context app, ComponentName component) {
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationListenerService.requestUnbind(component);
            return;
        }
        // Older versions only offer instance unbind on an already connected listener.
        // Re-register just our service, restoring the original manifest override immediately.
        PackageManager pm = app.getPackageManager();
        int before = pm.getComponentEnabledSetting(component);
        if (before != PackageManager.COMPONENT_ENABLED_STATE_DEFAULT &&
            before != PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
            throw new IllegalStateException("Listener is disabled");
        try {
            pm.setComponentEnabledSetting(component, PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP);
        } finally {
            pm.setComponentEnabledSetting(component, before, PackageManager.DONT_KILL_APP);
        }
    }

    private static synchronized void report(String result) {
        lastTime = System.currentTimeMillis();
        lastResult = result;
    }

    static String diagnose(Context context, boolean enable) {
        boolean allow = false;
        try { allow = enable && authorized(context) && "connected".equals(link.phase()); }
        catch (RuntimeException ignored) { /* Fail closed if the system cannot verify access. */ }
        probe.reset(allow, SystemClock.elapsedRealtime());
        return status(context);
    }

    static String status(Context context) {
        try {
            JSONObject result = new JSONObject()
                .put("brand", Build.BRAND).put("manufacturer", Build.MANUFACTURER)
                .put("lastDisconnect", context.getSharedPreferences("listener", Context.MODE_PRIVATE)
                    .getLong("lastDisconnect", 0))
                .put("android", Build.VERSION.RELEASE);
            boolean access = authorized(context);
            result.put("probe", probe.status(access, SystemClock.elapsedRealtime()));
            synchronized (link) {
                if (!access) link.revoked();
                result.put("granted", access).put("phase", link.phase()).put("stage", link.stage())
                    .put("attempts", link.attempts()).put("repair", link.repairing());
            }
            try {
                result.put("restricted", context.getSystemService(ActivityManager.class).isBackgroundRestricted());
            } catch (RuntimeException ignored) { /* Some vendors don't expose this check. */ }

            try {
                result.put("powerSave", context.getSystemService(PowerManager.class).isPowerSaveMode());
            } catch (RuntimeException ignored) { /* Optional diagnostic. */ }
            try {
                result.put("exempt", context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName()));
            } catch (RuntimeException ignored) { /* Keep the listener status available. */ }
            synchronized (Listener.class) {
                return result.put("result", lastResult).put("time", lastTime).toString();
            }
        } catch (JSONException | RuntimeException ignored) { return "{\"phase\":\"unavailable\"}"; }
    }

    @Override public void onCreate() {
        super.onCreate();
        link.created(this);
    }

    @Override public IBinder onBind(Intent intent) {
        IBinder binder = super.onBind(intent);
        if (binder != null) link.bound(this);
        return binder;
    }

    @Override public void onListenerConnected() {
        super.onListenerConnected();
        link.connected(this);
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

    private void lost(boolean destroyed) {
        if (!link.lost(this, destroyed)) return;
        try {
            if (authorized(this)) probe.disconnected(SystemClock.elapsedRealtime());
            else probe.reset(false, SystemClock.elapsedRealtime());
        } catch (RuntimeException ignored) {
            probe.reset(false, SystemClock.elapsedRealtime());
        }
        long lastDisconnect = System.currentTimeMillis();
        getSharedPreferences("listener", MODE_PRIVATE).edit()
            .putLong("lastDisconnect", lastDisconnect).putLong("disconnected", lastDisconnect).apply();
        Context app = getApplicationContext();
        recover(app);
    }

    static void recover(Context app) {
        connect(app, false);
        Handler retry = new Handler(Looper.getMainLooper());
        for (long delay : new long[]{20000L, 60000L}) {
            retry.postDelayed(() -> {
                retry(app);
            }, delay);
        }
    }

    @Override public void onListenerDisconnected() {
        super.onListenerDisconnected();
        lost(false);
    }

    @Override public void onDestroy() {
        lost(true);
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
        long ticket = probe.ticket(SystemClock.elapsedRealtime());
        worker.execute(() -> {
            try {
                if (!authorized(this)) {
                    probe.reset(false, SystemClock.elapsedRealtime());
                    return;
                }
                Capture batch = header(post);
                if (batch != null) {
                    String result = Database.open(this).transaction(store ->
                        batch.process(store, allowed -> readBody(post.getNotification().extras, allowed)));
                    report(result);
                    probe.record(ticket, batch);
                    if (batch.createdTasks > 0) Alarm.refresh(this);
                }
            } catch (Exception ignored) {
                // Only expose the outcome. Never log the notification or sender.
                report("本次通知读取失败，请检查正文或手动导入");
            }
        });
    }
}
