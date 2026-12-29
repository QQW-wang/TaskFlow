package local.taskflow.mobile;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import org.json.*;
import static local.taskflow.mobile.Store.*;

final class Inbox {
    static JSONObject settings(Store store) throws JSONException {
        JSONArray rows = store.list("settings");
        return rows.length() > 0 ? rows.getJSONObject(0) :
            new JSONObject().put("sources", new JSONArray()).put("mode", "review");
    }

    static JSONObject configure(Store store, JSONObject body) throws JSONException {
        String mode = body.getString("mode");
        check(mode.equals("review") || mode.equals("smart"), "请选择处理模式");
        JSONArray sources = body.getJSONArray("sources");
        Set<String> names = new LinkedHashSet<>();
        for (int i = 0; i < sources.length(); i++) names.add(name(sources.getString(i), 100));
        check(names.size() <= 50, "最多允许 50 个聊天");
        JSONObject config = settings(store);
        JSONObject previous = config.optJSONObject("since"), since = new JSONObject();
        for (String title : names) {
            check(!Capture.generic(title), "请填写具体的好友或群聊标题，不能使用通用标题 QQ");
            long start = allowed(config, title) ? (previous == null ? 0 : previous.optLong(title)) : System.currentTimeMillis();
            since.put(title, start);
        }
        JSONArray words = body.optJSONArray("keywords");
        if (words != null) {
            Set<String> unique = new LinkedHashSet<>();
            for (int i = 0; i < words.length(); i++) unique.add(name(words.getString(i), 30));
            check(unique.size() <= 30, "最多添加 30 个关键词");
            config.put("keywords", new JSONArray(unique));
        }
        return store.save("settings", config.put("sources", new JSONArray(names)).put("mode", mode).put("since", since));
    }

    static JSONObject summary(Store store) throws JSONException {
        JSONObject counts = new JSONObject();
        for (String[] row : store.db.query("SELECT state,COUNT(*),MAX(id) FROM entries WHERE kind='inbox' GROUP BY state"))
            counts.put(row[0], new JSONArray().put(Long.parseLong(row[1])).put(Long.parseLong(row[2])));
        return counts;
    }

    private static String fingerprint(String source, String text, String scope) {
        String key = scope + "\n" + source.length() + ":" +
            source + text.replaceAll("\\s+", "");
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(hash);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void attach(Store store, JSONObject item) throws JSONException {
        JSONObject data = new JSONObject(item.toString()).put("tags", new JSONArray().put("QQ"))
            .put("description", "来自 QQ · " + item.getString("source"));
        String category = Rules.category(item.getString("title"));
        if (!category.isEmpty()) data.getJSONArray("tags").put(category);
        item.put("task_id", Tasks.write(store, null, data).getLong("id"));
    }

    static boolean allowed(JSONObject settings, String title) throws JSONException {
        JSONArray sources = settings.getJSONArray("sources");
        for (int i = 0; i < sources.length(); i++) if (title.equals(sources.getString(i))) return true;
        return false;
    }

    static String ingest(Store store, String source, String text, Instant received, boolean manual)
            throws JSONException {
        return ingest(store, settings(store), source, text, received, manual, false);
    }

    static String ingest(Store store, JSONObject config, String source, String text, Instant received,
                         boolean manual, boolean rolling) throws JSONException {
        source = name(source, 100);
        text = text.trim();
        boolean smart = false;
        if (!manual) {
            if (!allowed(config, source)) return "filtered";
            long age = Duration.between(received, Instant.now()).getSeconds();
            if (age < -300 || age > 86400) return "filtered";
            smart = "smart".equals(config.getString("mode")) && age < 300;
        }
        JSONObject item = Rules.extract(text, received, config.optJSONArray("keywords"));
        if (item == null) return "filtered";
        String key = null;
        if (manual) {
            key = fingerprint(source, text, received.atOffset(Rules.CHINA).toLocalDate().toString());
            if (!store.db.query("SELECT id FROM entries WHERE fingerprint=?", key).isEmpty()) return "duplicate";
        } else {
            // Reposts and overlapping batches share this short-lived digest, even after dismissal.
            long ms = received.toEpochMilli();
            String digest = fingerprint(source, text, "notification");
            store.db.exec("DELETE FROM qq_seen WHERE last_ms<?", Long.toString(System.currentTimeMillis()-86400000L));
            List<String[]> rows = store.db.query("SELECT last_ms FROM qq_seen WHERE digest=?", digest);
            long last = rows.isEmpty() ? 0 : Long.parseLong(rows.get(0)[0]);
            if (ms <= last) return "duplicate";
            if (ms - last < 120000L && !rolling) return "duplicate";
            store.db.exec("INSERT OR REPLACE INTO qq_seen(digest,last_ms) VALUES(?,?)", digest, Long.toString(ms));
            if (rolling && last > 0) return "duplicate";
        }
        String[] parts = text.split("[；;，,\\n。]+");
        if (parts.length >= 2 && parts.length <= 6) {
            List<JSONObject> drafts = new ArrayList<>();
            for (String part : parts) {
                JSONObject draft = Rules.extract(part.trim(), received, config.optJSONArray("keywords"));
                if (draft == null || draft.isNull("planned_date")) break;
                drafts.add(draft);
            }
            if (drafts.size() == parts.length) {
                for (JSONObject draft : drafts) {
                    saveItem(store, draft.put("split", true).put("clear", false), source, received, false, key);
                    key = null;
                }
                return "pending";
            }
        }
        return saveItem(store, item, source, received, smart, key);
    }

    private static String saveItem(Store store, JSONObject item, String source, Instant received,
                                   boolean smart, String key) throws JSONException {
        boolean auto = smart && item.getBoolean("clear");
        String state = auto ? "automatic" : "pending";
        item.put("state", state).put("source", source).put("received_at", received.toString())
            .put("task_id", JSONObject.NULL);
        if (auto) attach(store, item);
        store.save("inbox", item);
        if (key != null) store.db.exec("UPDATE entries SET fingerprint=? WHERE id=?", key, Long.toString(item.getLong("id")));
        return state;
    }

    private static void forget(Store store, JSONObject item) throws JSONException {
        store.save("inbox", new JSONObject().put("id", item.getLong("id")).put("state", "ignored"));
    }

    static void forgetTask(Store store, long taskId) throws JSONException {
        JSONArray items = store.list("inbox");
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            if (item.optLong("task_id") == taskId) forget(store, item);
        }
    }

    static Object decide(Store store, long id, JSONObject data) throws JSONException {
        JSONObject item = store.get("inbox", id);
        check("pending".equals(item.getString("state")), "这条消息已经处理");
        if ("ignore".equals(data.getString("action"))) {
            forget(store, item);
            return JSONObject.NULL;
        }
        check("accept".equals(data.getString("action")), "请选择处理方式");
        item.put("title", name(data.getString("title"), 200)).put("priority", data.getString("priority"))
            .put("due_date", data.get("due_date")).put("state", "accepted");
        if (!item.isNull("due_date"))
            item.put("planned_date", Instant.parse(item.getString("due_date")).atOffset(Rules.CHINA)
                .toLocalDate().toString());
        if (!item.isNull("due_date") && !data.isNull("reminder_minutes"))
            item.put("reminder_minutes", data.get("reminder_minutes"));
        if (data.has("planned_date")) item.put("planned_date", data.get("planned_date"));
        if (item.isNull("planned_date")) item.remove("repeat_rule");
        if (data.has("repeat_rule") && !item.isNull("planned_date"))
            item.put("repeat_rule", data.get("repeat_rule"));
        item.put("category", Rules.category(item.getString("title")));
        attach(store, item);
        return store.save("inbox", item);
    }
}
