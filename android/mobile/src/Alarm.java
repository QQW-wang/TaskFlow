package local.taskflow.mobile;

import android.app.*;
import android.content.*;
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

    static void refresh(Context context) {
        Context app = context.getApplicationContext();
        worker.execute(() -> schedule(app));
    }

    @Override public void onReceive(Context context, Intent intent) {
        PendingResult pending = goAsync();
        worker.execute(() -> {
            try { schedule(context.getApplicationContext()); }
            finally { pending.finish(); }
        });
    }

    private static void schedule(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getBroadcast(context, 0, new Intent(context, Alarm.class),
            PendingIntent.FLAG_IMMUTABLE);
        try {
            if (!enabled(context)) {
                alarms.cancel(wake);
                return;
            }
            Reminders plan = Database.open(context).transaction(store -> {
                Reminders due = Reminders.collect(store, System.currentTimeMillis());
                if (due.count > 0) notifyDue(context, due);
                return due;
            });
            if (plan.next == Long.MAX_VALUE) alarms.cancel(wake);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, plan.next, wake);
        } catch (Exception ignored) {
            // Permission may have been revoked. Rescan on next resume or task edit.
        }
    }

    private static void notifyDue(Context context, Reminders due) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "任务提醒",
            NotificationManager.IMPORTANCE_DEFAULT));
        Intent activity = new Intent(context, Home.class).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent open = PendingIntent.getActivity(context, 0, activity, PendingIntent.FLAG_IMMUTABLE);
        Notification note = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentTitle("TaskFlow · 任务提醒")
            .setContentText(due.count == 1 ? due.firstTitle : due.firstTitle + " 等 " + due.count + " 项任务")
            .setContentIntent(open).setAutoCancel(true).build();
        manager.notify(1, note);
    }
}
