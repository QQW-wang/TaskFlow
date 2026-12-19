package local.taskflow.mobile;

import android.app.Notification;
import android.service.notification.*;
import java.time.Instant;
import java.util.concurrent.*;

public final class Listener extends NotificationListenerService {
    private static final Executor worker = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
        new ArrayBlockingQueue<Runnable>(64), new ThreadPoolExecutor.DiscardPolicy());

    @Override public void onNotificationPosted(StatusBarNotification post) {
        if (!"com.tencent.mobileqq".equals(post.getPackageName())) return;
        Notification n = post.getNotification();
        if ((n.flags & (Notification.FLAG_GROUP_SUMMARY | Notification.FLAG_ONGOING_EVENT)) != 0) return;
        worker.execute(() -> {
            try {
                String title = n.extras.getCharSequence(Notification.EXTRA_TITLE, "").toString().trim();
                if (title.isEmpty() || title.length() > 100) return;
                Database.open(this).transaction(store -> {
                    if (!Inbox.allowed(Inbox.settings(store), title)) return null;
                    String text = n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT, "").toString().trim();
                    if (text.isEmpty()) text = n.extras.getCharSequence(Notification.EXTRA_TEXT, "").toString().trim();
                    return Inbox.ingest(store, title, text, Instant.ofEpochMilli(post.getPostTime()), false);
                });
            } catch (Exception ignored) {
                // Unsupported layouts and private notification content must never enter logs.
            }
        });
    }
}
