package local.taskflow.mobile;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.widget.RemoteViews;
import java.time.*;
import java.util.*;
import org.json.*;

public final class TodayWidget extends AppWidgetProvider {
    private static final java.util.concurrent.Executor worker =
        java.util.concurrent.Executors.newSingleThreadExecutor();

    static PendingIntent open(Context c, String shortcut) {
        Intent intent = new Intent(c, Home.class).setAction(shortcut).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, 0, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        PendingResult pending = goAsync();
        worker.execute(() -> {
            try { update(c.getApplicationContext()); }
            finally { pending.finish(); }
        });
    }

    static void refresh(Context c) {
        worker.execute(() -> update(c.getApplicationContext()));
    }

    private static int id(Context c, String name) {
        return c.getResources().getIdentifier(name, "id", c.getPackageName());
    }

    private static void update(Context c) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(c);
            int[] ids = manager.getAppWidgetIds(new ComponentName(c, TodayWidget.class));
            if (ids.length == 0) return;
            RemoteViews view = new RemoteViews(c.getPackageName(),
                c.getResources().getIdentifier("today_widget", "layout", c.getPackageName()));
            JSONArray tasks = Database.open(c).transaction(store -> store.list("task"));
            LocalDateTime now = LocalDateTime.now();
            LocalDate today = now.toLocalDate();
            List<JSONObject> rows = new ArrayList<>();
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.getJSONObject(i);
                if (!t.isNull("deleted_at") || "done".equals(t.getString("status"))) continue;
                LocalDateTime due = t.isNull("due_date") ? LocalDateTime.MAX :
                    Instant.parse(t.getString("due_date")).atZone(ZoneId.systemDefault()).toLocalDateTime();
                JSONObject s = t.optJSONObject("schedule");
                LocalDateTime plan = t.isNull("planned_date") ? LocalDateTime.MAX :
                    LocalDate.parse(t.getString("planned_date")).atTime(s == null || s.isNull("start")
                        ? LocalTime.MAX : LocalTime.parse(s.getString("start")));
                LocalDateTime at = due.isBefore(plan) ? due : plan;
                if (at.toLocalDate().isAfter(today)) continue;
                String label = due.isBefore(now) ? "逾期" : at.toLocalDate().isBefore(today) ? "待办" :
                    at.toLocalTime().equals(LocalTime.MAX) ? "今天" : at.toLocalTime().toString().substring(0,5);
                rows.add(t.put("label", label).put("order", (due.isBefore(now) ? "0" : "1") + at.toString()));
            }
            rows.sort(Comparator.comparing(t -> t.optString("order")));
            view.setTextViewText(id(c,"today"), "今日任务 · " + rows.size());
            for (String name : new String[]{"today","focus","add"})
                view.setOnClickPendingIntent(id(c,name), open(c,name));
            int lateColor = c.getColor(c.getResources().getIdentifier("widget_late","color",c.getPackageName()));
            int normalColor = c.getColor(c.getResources().getIdentifier("widget_text","color",c.getPackageName()));
            for (int i = 0; i < 3; i++) {
                int field = id(c, "entry" + i);
                JSONObject t = i < rows.size() ? rows.get(i) : null;
                view.setTextColor(field, t != null && "逾期".equals(t.optString("label")) ? lateColor : normalColor);
                view.setTextViewText(field, t == null ? (i == 0 ? "今天暂无待办" : "") :
                    t.getString("label") + ("high".equals(t.optString("priority")) ? "   ★ " : "   ") + t.getString("title"));
                view.setOnClickPendingIntent(field, open(c, t == null ? "today" : "task/" + t.getLong("id")));
            }
            manager.updateAppWidget(ids, view);
        } catch (Exception ignored) {
            // Retry on the next launcher refresh or task edit.
        }
    }
}
