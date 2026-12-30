package local.taskflow.mobile;

import android.app.*;
import android.content.*;
import org.json.*;
import java.util.concurrent.*;

public final class Alarm extends BroadcastReceiver {
    private static final String CHANNEL = "task-reminders";
    private static final Executor worker = Executors.newSingleThreadExecutor();

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() &&
            (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    private static final java.util.concurrent.atomic.AtomicBoolean queued = new java.util.concurrent.atomic.AtomicBoolean();

    static void refresh(Context context) {
        if (!queued.compareAndSet(false, true)) return;
        Context app = context.getApplicationContext();
        worker.execute(() -> {
            queued.set(false);
            schedule(app, 0);
        });
    }

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult pending = goAsync();
        worker.execute(() -> {
            Context app = context.getApplicationContext();
            try {
                if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) ||
                    Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) Listener.recover(app);
                if (intent.hasExtra("id")) {
                    boolean complete = "done".equals(intent.getAction());
                    synchronized (WorkspaceSync.class) {
                        boolean changed = Database.open(app).transaction(store -> Reminders.action(store,
                            intent.getLongExtra("id", -1), intent.getLongExtra("stamp", -1), complete,
                            System.currentTimeMillis()));
                        if (changed && complete) WorkspaceSync.taskChanged(app);
                    }
                }
            } catch (Exception ignored) {
                // An old notification can outlive the task.
            }
            try { schedule(app, intent.getIntExtra("retry", 0)); }
            finally { pending.finish(); }
        });
    }

    static int repeatInterval(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE).getInt("interval", 0);
    }

    private static PendingIntent wakeup(Context context, int retry) {
        return PendingIntent.getBroadcast(context, 0, new Intent(context, Alarm.class)
            .putExtra("retry", retry), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void schedule(Context context, int attempts) {
        TodayWidget.refresh(context);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        try {
            PendingIntent wake = wakeup(context, 0);
            if (!enabled(context)) {
                alarms.cancel(wake);
                return;
            }
            Reminders plan = Database.open(context).transaction(store -> {
                Reminders due = Reminders.collect(store, System.currentTimeMillis(), repeatInterval(context));
                notifyDue(context, due);
                return due;
            });
            if (plan.next == Long.MAX_VALUE) alarms.cancel(wake);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, plan.next, wake);
        } catch (Exception failure) {
            long delay = Reminders.retryDelay(attempts);
            if (delay == 0) return;
            try {
                if (enabled(context)) alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,
                    System.currentTimeMillis() + delay, wakeup(context, attempts + 1));
            } catch (RuntimeException unavailable) {
                // The system may reject alarm scheduling. Foreground resume rescans.
            }
        }
    }

    private static PendingIntent action(Context c, String action, long id, long stamp) {
        Intent intent = new Intent(c, Alarm.class).setAction(action)
            .setData(android.net.Uri.parse("taskflow://alarm/" + id + "/" + stamp))
            .putExtra("id", id).putExtra("stamp", stamp);
        return PendingIntent.getBroadcast(c, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private static void notifyDue(Context context, Reminders due) throws JSONException {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (android.service.notification.StatusBarNotification n : manager.getActiveNotifications()) {
            if (CHANNEL.equals(n.getNotification().getChannelId()) && !due.active.contains(n.getTag()))
                manager.cancel(n.getTag(), n.getId());
        }
        if (due.count == 0) return;
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "任务提醒",
            NotificationManager.IMPORTANCE_DEFAULT));
        for (JSONObject task : due.deliveries) {
            long id = task.getLong("id"), stamp = task.getLong("reminded_at");
            Notification note = new Notification.Builder(context, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_popup_reminder)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentTitle(stamp > java.time.Instant.parse(task.getString("due_date")).toEpochMilli()
                    ? "TaskFlow · 逾期提醒" : "TaskFlow · 任务提醒")
                .setContentText(task.getString("title"))
                .addAction(new Notification.Action.Builder(null, "完成", action(context,"done",id,stamp)).build())
                .addAction(new Notification.Action.Builder(null, "10 分钟后", action(context,"later",id,stamp)).build())
                .setContentIntent(TodayWidget.open(context,"task/" + id)).setAutoCancel(true).build();
            manager.notify(id + "/" + stamp, 1, note);
        }
    }
}
