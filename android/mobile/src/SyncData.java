package local.taskflow.mobile;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import org.json.*;
import static local.taskflow.mobile.Store.check;

/** Local IDs stay local. Keep only the common revision and a digest of each local row. */
final class SyncData {
    private static final String[] KINDS = {"project", "task", "focus"};

    static void create(Store.Sql db) {
        db.exec("CREATE TABLE sync_map (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, " +
            "uid TEXT NOT NULL, revision TEXT NOT NULL DEFAULT '', stamp TEXT NOT NULL DEFAULT '', " +
            "UNIQUE(kind,uid))");
    }

    static String digest(byte[] value) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(value))
                hex.append(Integer.toHexString((b & 255) + 256).substring(1));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static String hash(String value) { return digest(value.getBytes(StandardCharsets.UTF_8)); }

    private static void track(Store store, String id, String kind, String uid) {
        store.db.exec("INSERT INTO sync_map(id,kind,uid) VALUES (?,?,?)", id, kind, uid);
    }

    private static String random() { return UUID.randomUUID().toString().replace("-", ""); }

    static void successor(Store store, long parent, long child) {
        String id = Long.toString(parent);
        List<String[]> rows = store.db.query("SELECT uid FROM sync_map WHERE id=?", id);
        String uid = rows.isEmpty() ? random() : rows.get(0)[0];
        if (rows.isEmpty()) track(store, id, "task", uid);
        String next = hash("next:" + uid).substring(0, 32);
        // Restoring an earlier date can leave a pending deletion for the next occurrence.
        List<String[]> prior = store.db.query("SELECT m.id,coalesce(e.id,0) FROM sync_map m " +
            "LEFT JOIN entries e ON e.id=m.id WHERE m.kind='task' AND m.uid=?", next);
        if (prior.isEmpty()) track(store, Long.toString(child), "task", next);
        else if ("0".equals(prior.get(0)[1]))
            store.db.exec("UPDATE sync_map SET id=?,stamp='' WHERE id=?", Long.toString(child),prior.get(0)[0]);
        else store.remove("task", child);
    }

    private static JSONObject body(String raw) throws JSONException {
        JSONObject value = new JSONObject(raw);
        value.remove("id");
        value.remove("owner_id");
        value.remove("reminded_at");
        value.remove("snoozed_until");
        return value;
    }

    static JSONObject focus(Store store, JSONObject data) throws JSONException {
        int minutes = data.getInt("minutes");
        check(minutes > 0 && minutes <= 1440, "请检查专注时长");
        String uid = data.isNull("session_id") ? null : data.getString("session_id");
        if (uid != null) {
            check(uid.matches("[0-9a-f]{32}"), "专注标识无效");
            List<String[]> rows = store.db.query(
                "SELECT id FROM sync_map WHERE kind='focus' AND uid=?", uid);
            if (!rows.isEmpty()) {
                JSONObject saved = store.get("focus", Long.parseLong(rows.get(0)[0]));
                check(minutes == saved.getInt("minutes") &&
                    saved.get("task_id").toString().equals(data.get("task_id").toString()),
                    "这次专注的记录已变化，请核对统计");
                return saved;
            }
        }
        JSONObject saved = store.save("focus", new JSONObject().put("minutes", minutes)
            .put("task_id", data.get("task_id")).put("finished_at", java.time.Instant.now().toString()));
        if (uid != null) track(store, saved.getString("id"), "focus", uid);
        return saved;
    }

    static JSONArray changes(Store store) throws JSONException {
        return records(store, false);
    }

    // Compare the same local stamps as changes(), without allocating sync IDs or
    // reading any QQ inbox data. Missing mapped rows are pending tombstones.
    static JSONObject pending(Store store) throws JSONException {
        int added=0, edited=0, removed=0, trash=0;
        JSONObject counts=new JSONObject();
        for (String kind : KINDS) counts.put(kind,0);
        for (String[] row : store.db.query(
                "SELECT e.kind,e.body,coalesce(m.revision,''),coalesce(m.stamp,'') " +
                "FROM entries e LEFT JOIN sync_map m ON m.id=e.id " +
                "WHERE e.kind IN ('task','project','focus') UNION ALL " +
                "SELECT m.kind,'',m.revision,m.stamp FROM sync_map m " +
                "LEFT JOIN entries e ON e.id=m.id WHERE e.id IS NULL")) {
            if (row[1].isEmpty()) removed++;
            else {
                JSONObject value=body(row[1]);
                if (!row[3].isEmpty() && hash(value.toString()).equals(row[3])) continue;
                if (row[2].isEmpty()) added++;
                else edited++;
                if ("task".equals(row[0]) && !value.isNull("deleted_at")) trash++;
            }
            counts.put(row[0],counts.getInt(row[0])+1);
        }
        return counts.put("added",added).put("edited",edited).put("removed",removed)
            .put("trash",trash).put("checked",System.currentTimeMillis());
    }

    static JSONArray records(Store store, boolean all) throws JSONException {
        Store.Sql db = store.db;
        for (String[] row : db.query("SELECT id,kind FROM entries WHERE kind IN ('project','task','focus')" +
                " AND id NOT IN (SELECT id FROM sync_map)"))
            track(store, row[0], row[1], random());
        Map<String, String> ids = new HashMap<>();
        for (String[] r : db.query("SELECT id,uid FROM sync_map")) ids.put(r[0], r[1]);
        JSONArray result = new JSONArray();
        // Missing entries are tombstones until the remote deletion is acknowledged.
        for (String[] r : db.query("SELECT m.kind,m.uid,m.revision,m.stamp,coalesce(e.body,'') " +
                "FROM sync_map m LEFT JOIN entries e ON e.id=m.id ORDER BY m.id")) {
            JSONObject value = null;
            if (!r[4].isEmpty()) {
                value = body(r[4]);
                if (!all && hash(value.toString()).equals(r[3])) continue;
                String ref = r[0].equals("task") ? "project" : r[0].equals("focus") ? "task" : null;
                if (ref != null) {
                    String uid = ids.get(String.valueOf(value.remove(ref + "_id")));
                    value.put(ref, uid == null ? JSONObject.NULL : uid);
                }
            }
            if (all && value == null) continue;
            JSONObject row = new JSONObject().put("kind", r[0]).put("uid", r[1])
                .put("value", value == null ? JSONObject.NULL : value);
            if (!all) row.put("base", r[2].isEmpty() ? JSONObject.NULL : r[2]);
            result.put(row);
        }
        return result;
    }

    // Called in a fresh transaction after network I/O. A new edit invalidates the download.
    static boolean apply(Store store, JSONArray sent, JSONArray records) throws JSONException {
        if (!changes(store).toString().equals(sent.toString())) return false;
        write(store, sent, records, false);
        return true;
    }

    static void write(Store store, JSONArray sent, JSONArray records, boolean restoring) throws JSONException {
        Map<String, String[]> previous = new HashMap<>();
        for (String[] r : store.db.query("SELECT m.kind,m.uid,m.id,m.revision,coalesce(e.body,'') " +
                "FROM sync_map m LEFT JOIN entries e ON e.id=m.id"))
            previous.put(r[0] + r[1], r);
        Map<String, Long> ids = new HashMap<>();
        Set<String> uploaded = new HashSet<>();
        for (int i = 0; i < sent.length(); i++) {
            JSONObject r = sent.getJSONObject(i);
            uploaded.add(r.getString("kind") + r.getString("uid"));
        }
        if (!restoring) {
            Map<String,String> remote = new HashMap<>();
            for (int i=0; i<records.length(); i++) {
                JSONObject row = records.getJSONObject(i);
                remote.put(row.getString("kind")+row.getString("uid"), row.getString("revision"));
            }
            for (Map.Entry<String,String[]> e : previous.entrySet()) {
                String[] old = e.getValue();
                if (!old[4].isEmpty() && (!old[3].equals(remote.get(e.getKey())) || uploaded.contains(e.getKey()))) {
                    Backup.save(store, "sync");
                    break;
                }
            }
        }
        for (String kind : KINDS) {
            for (int i = 0; i < records.length(); i++) {
                JSONObject row = records.getJSONObject(i);
                if (!kind.equals(row.getString("kind"))) continue;
                String uid = row.getString("uid"), key = kind + uid, revision = restoring ? "" : row.getString("revision");
                check(uid.matches("[0-9a-f]{32}") && (restoring || revision.matches("[0-9a-f]{64}")) &&
                    !ids.containsKey(key), "同步记录无效");
                String[] old = previous.remove(key);
                boolean existing = old != null && !old[4].isEmpty();
                if (!restoring && existing && revision.equals(old[3]) && !uploaded.contains(key)) {
                    ids.put(key, Long.parseLong(old[2]));
                    continue;
                }
                JSONObject value = new JSONObject(row.getJSONObject("value").toString());
                value.remove("id");
                if (existing) value.put("id", Long.parseLong(old[2]));
                else if (old != null) untrack(store, old[2]);
                if (kind.equals("task")) {
                    value.put("owner_id", 1);
                    value.remove("reminded_at");
                    value.remove("snoozed_until");
                    if (existing && !restoring) {
                        JSONObject prior = new JSONObject(old[4]);
                        if (Reminders.key(prior).equals(Reminders.key(value))) {
                            value.put("reminded_at", prior.opt("reminded_at"));
                            if (value.isNull("deleted_at") && !"done".equals(value.optString("status")))
                                value.put("snoozed_until", prior.opt("snoozed_until"));
                        }
                    }
                }
                String ref = kind.equals("task") ? "project" : kind.equals("focus") ? "task" : null;
                if (ref != null) {
                    Object foreign = value.remove(ref);
                    Long target = ids.get(ref + foreign);
                    check(foreign == JSONObject.NULL || target != null, "关联记录不完整");
                    value.put(ref + "_id", target == null ? JSONObject.NULL : target);
                }
                if (restoring) Backup.validate(store, kind, value);
                else if (kind.equals("task")) Tasks.validate(store, value);
                long id = store.save(kind, value).getLong("id");
                ids.put(key, id);
                if (!existing) track(store, Long.toString(id), kind, uid);
                // Restoring is a local edit. Never adopt a backup as the PC's acknowledged state.
                if (!restoring) store.db.exec("UPDATE sync_map SET revision=?, stamp=? WHERE id=?", revision,
                    hash(body(value.toString()).toString()), Long.toString(id));
                else if (!existing && old != null)
                    store.db.exec("UPDATE sync_map SET revision=? WHERE id=?", old[3], Long.toString(id));
            }
        }
        check(ids.size() == records.length(), "同步数据不完整");
        for (String[] r : previous.values()) {
            long id = Long.parseLong(r[2]);
            if ("task".equals(r[0])) Inbox.forgetTask(store, id);
            store.remove(r[0], id);
            if (!restoring) untrack(store, r[2]);
        }
    }

    private static void untrack(Store store, String id) {
        store.db.exec("DELETE FROM sync_map WHERE id=?", id);
    }
}
