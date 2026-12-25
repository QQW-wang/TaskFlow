package local.taskflow.mobile;

import java.time.*;
import org.json.*;
import static local.taskflow.mobile.Store.*;

final class Tasks {
    private static final String[] FIELDS = {"title", "priority", "status", "due_date", "planned_date",
        "description", "tags", "subtasks", "project_id", "sort_order", "reminder_minutes", "repeat_rule", "schedule"};

    private static JSONObject empty() throws JSONException {
        JSONObject t = new JSONObject();
        for (String key : FIELDS) t.put(key, JSONObject.NULL);
        return t.put("owner_id", 1).put("status", "todo").put("previous_status", "todo")
            .put("created_at", Instant.now().toString()).put("completed_at", JSONObject.NULL)
            .put("deleted_at", JSONObject.NULL).put("priority", "medium").put("sort_order", 0)
            .put("tags", new JSONArray()).put("subtasks", new JSONArray());
    }

    static void validate(Store store, JSONObject task) throws JSONException {
        check(!task.isNull("title"), "请填写任务标题");
        task.put("title", name(task.getString("title"), 200));
        check(task.getString("status").matches("todo|in_progress|done"), "请检查任务状态");
        check(task.getString("priority").matches("low|medium|high"), "请检查优先级");
        if (!task.isNull("project_id")) store.get("project", task.getLong("project_id"));
        if (!task.isNull("due_date")) Instant.parse(task.getString("due_date"));
        if (!task.isNull("planned_date")) LocalDate.parse(task.getString("planned_date"));
        if (!task.isNull("reminder_minutes"))
            check(!task.isNull("due_date") && task.getInt("reminder_minutes") >= 0, "提醒需要截止时间");
        if (!task.isNull("schedule")) {
            JSONObject s = task.getJSONObject("schedule");
            check(s.length() == 3 && s.has("start") && (s.isNull("start") || (!task.isNull("planned_date")
                && s.getString("start").matches("([01][0-9]|2[0-3]):[0-5][0-9]"))), "请检查开始时间");
            check(s.get("minutes") instanceof Number && s.getDouble("minutes") == s.getInt("minutes")
                && s.getInt("minutes") > 0 && s.getInt("minutes") <= 1440, "请检查预计时长");
            JSONArray alerts = s.getJSONArray("alerts");
            java.util.Set<Integer> offsets = new java.util.HashSet<>();
            for (int i = 0; i < alerts.length(); i++) {
                int n = alerts.getInt(i);
                check(!task.isNull("reminder_minutes") && alerts.get(i) instanceof Number && alerts.getDouble(i) == n
                    && java.util.Arrays.asList(-15,0,10,30,60,1440).contains(n) && offsets.add(n), "请检查追加提醒");
            }
        }
        if (!task.isNull("repeat_rule"))
            check(task.getString("repeat_rule").matches("daily|weekly|monthly") &&
                (!task.isNull("due_date") || !task.isNull("planned_date")), "重复任务需要计划日期或截止时间");
        JSONArray tags = task.getJSONArray("tags"), steps = task.getJSONArray("subtasks");
        check(tags.length() <= 20 && steps.length() <= 100, "最多 20 个标签和 100 个子任务");
        for (int i = 0; i < tags.length(); i++) name(tags.getString(i), 30);
        for (int i = 0; i < steps.length(); i++) name(steps.getJSONObject(i).getString("title"), 200);
    }

    private static LocalDate advance(LocalDate day, String rule) {
        if ("monthly".equals(rule)) return day.plusMonths(1);
        return day.plusDays("weekly".equals(rule) ? 7 : 1);
    }

    private static JSONObject repeat(JSONObject t) throws JSONException {
        String rule = t.getString("repeat_rule");
        JSONObject next = empty();
        for (String key : FIELDS) if (t.has(key)) next.put(key, t.get(key));
        next.put("status", "todo").put("sort_order", 0);
        if (!t.isNull("planned_date"))
            next.put("planned_date", advance(LocalDate.parse(t.getString("planned_date")), rule).toString());
        if (!t.isNull("due_date")) {
            OffsetDateTime time = Instant.parse(t.getString("due_date")).atOffset(ZoneOffset.UTC);
            next.put("due_date", advance(time.toLocalDate(), rule).atTime(time.toLocalTime())
                .toInstant(ZoneOffset.UTC).toString());
        }
        JSONArray steps = new JSONArray(t.getJSONArray("subtasks").toString());
        for (int i = 0; i < steps.length(); i++) steps.getJSONObject(i).put("done", false);
        return next.put("subtasks", steps);
    }

    static JSONObject write(Store store, JSONObject existing, JSONObject data) throws JSONException {
        JSONObject task = existing == null ? empty() : existing;
        String before = task.getString("status");
        String previous = Reminders.key(task);
        for (String key : FIELDS) if (data.has(key)) task.put(key, data.get(key));
        JSONObject s = task.optJSONObject("schedule");
        if (s != null) {
            if (task.isNull("planned_date")) s.put("start", JSONObject.NULL);
            if (task.isNull("reminder_minutes")) s.put("alerts", new JSONArray());
        }
        if (!previous.equals(Reminders.key(task))) task.remove("reminded_at");
        if (!task.has("reminded_at") || "done".equals(task.getString("status"))) task.remove("snoozed_until");
        validate(store, task);
        JSONObject next = null;
        if (!before.equals(task.getString("status"))) {
            if ("done".equals(task.getString("status"))) {
                task.put("previous_status", before).put("completed_at", Instant.now().toString());
                if (!task.isNull("repeat_rule") && !task.optBoolean("next_created")) {
                    task.put("next_created", true);
                    next = repeat(task);
                }
            } else task.put("completed_at", JSONObject.NULL);
        }
        store.save("task", task);
        if (next != null) {
            store.save("task", next);
            SyncData.successor(store, task.getLong("id"), next.getLong("id"));
        }
        return task;
    }
}
