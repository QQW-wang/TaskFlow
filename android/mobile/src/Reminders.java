package local.taskflow.mobile;

import java.time.Instant;
import org.json.*;

/** One alarm for the earliest active task. Re-read the current rows before delivering it. */
final class Reminders {
    long next = Long.MAX_VALUE;
    int count;
    String firstTitle;

    static long retryDelay(int attempts) {
        if (attempts == 0) return 60000L;
        if (attempts == 1) return 300000L;
        if (attempts == 2) return 900000L;
        return 0;
    }

    final java.util.List<JSONObject> deliveries = new java.util.ArrayList<>();
    final java.util.Set<String> active = new java.util.HashSet<>();

    static String key(JSONObject task) {
        JSONObject s = task.optJSONObject("schedule");
        String due = task.isNull("due_date") ? "" : Instant.parse(task.optString("due_date")).toString();
        return due + "/" + task.optString("reminder_minutes") + "/" +
            (s == null ? "[]" : s.optString("alerts", "[]"));
    }

    static boolean action(Store store, long id, long stamp, boolean complete, long now) throws JSONException {
        JSONObject t = store.get("task", id);
        if (t.optLong("reminded_at", Long.MIN_VALUE) != stamp || !t.isNull("deleted_at")
                || !t.isNull("snoozed_until") || "done".equals(t.getString("status"))) return false;
        if (complete) Tasks.write(store, t, new JSONObject().put("status", "done"));
        else store.save("task", t.put("snoozed_until", now + 600000L));
        return true;
    }

    static Reminders collect(Store store, long now, int interval) throws JSONException {
        Reminders result = new Reminders();
        JSONArray tasks = store.list("task");
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.getJSONObject(i);
            if (!task.isNull("deleted_at") || "done".equals(task.getString("status")) ||
                task.isNull("due_date") || task.isNull("reminder_minutes")) continue;
            long due = Instant.parse(task.getString("due_date")).toEpochMilli();
            long last = task.optLong("reminded_at", Long.MIN_VALUE);
            long snooze = task.optLong("snoozed_until", Long.MIN_VALUE);
            JSONObject schedule = task.optJSONObject("schedule");
            JSONArray extra = schedule == null ? new JSONArray() : schedule.getJSONArray("alerts");
            long latest = Long.MIN_VALUE;
            // Three bounded, device-local follow-ups. One latest delivery after a long sleep.
            int repeats = interval > 0 ? 3 : 0;
            for (int j = -1; j < extra.length() + repeats; j++) {
                int offset = j < 0 ? task.getInt("reminder_minutes") :
                    j < extra.length() ? extra.getInt(j) : -interval * (j - extra.length() + 1);
                long time = due - offset * 60000L;
                if (time <= last || time <= snooze) continue;
                if (time > now) result.next = Math.min(result.next, time);
                else latest = Math.max(latest, time);
            }
            if (snooze > now) {
                result.next = Math.min(result.next, snooze);
                continue;
            }
            latest = Math.max(latest, snooze);
            if (latest > now - 7200000L) {
                if (result.count++ == 0) result.firstTitle = task.getString("title");
                task.remove("snoozed_until");
                store.save("task", task.put("reminded_at", latest));
                result.deliveries.add(task);
                last = latest;
            }
            if (last != Long.MIN_VALUE) result.active.add(task.getLong("id") + "/" + last);
        }
        return result;
    }
}
