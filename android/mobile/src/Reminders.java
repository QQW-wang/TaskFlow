package local.taskflow.mobile;

import java.time.Instant;
import org.json.*;

/** One alarm for the earliest active task. Re-read the current rows before delivering it. */
final class Reminders {
    long next = Long.MAX_VALUE;
    int count;
    String firstTitle;

    static Reminders collect(Store store, long now) throws JSONException {
        Reminders result = new Reminders();
        JSONArray tasks = store.list("task");
        for (int i = 0; i < tasks.length(); i++) {
            JSONObject task = tasks.getJSONObject(i);
            if (!task.isNull("deleted_at") || "done".equals(task.getString("status")) ||
                task.isNull("due_date") || task.isNull("reminder_minutes")) continue;
            long time = Instant.parse(task.getString("due_date")).toEpochMilli()
                - task.getLong("reminder_minutes") * 60000L;
            if (time == task.optLong("reminded_at", Long.MIN_VALUE)) continue;
            if (time > now) {
                result.next = Math.min(result.next, time);
            } else if (now - time < 7200000L) {
                if (result.count++ == 0) result.firstTitle = task.getString("title");
                store.save("task", task.put("reminded_at", time));
            }
        }
        return result;
    }
}
