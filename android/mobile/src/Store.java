package local.taskflow.mobile;

import java.time.Instant;
import java.util.*;
import org.json.*;

/** Every read-modify-write operation runs in one SQLite transaction, including QQ imports. */
final class Store {
    interface Sql {
        void exec(String sql, String... args);
        List<String[]> query(String sql, String... args);
    }

    static void createSeen(Sql db) {
        db.exec("CREATE TABLE qq_seen (digest TEXT PRIMARY KEY, last_ms INTEGER NOT NULL)");
        db.exec("CREATE INDEX by_time ON qq_seen(last_ms)");
    }

    static void create(Sql db) {
        Backup.create(db);
        createSeen(db);
        SyncData.create(db);
        db.exec("CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, " +
            "body TEXT NOT NULL, state TEXT NOT NULL, fingerprint TEXT UNIQUE)");
        db.exec("CREATE INDEX by_kind ON entries(kind, state, id)");
        indexVisible(db);
    }

    private static void indexVisible(Sql db) {
        db.exec("CREATE INDEX IF NOT EXISTS visible_entries ON entries(kind,id) WHERE state!='ignored'");
    }

    static void upgrade(Sql db, int from) {
        if (from < 1 || from > 4) throw new IllegalStateException("Unsupported database version");
        if (from == 1) createSeen(db);
        if (from < 3) SyncData.create(db);
        if (from < 4) Backup.create(db);
        indexVisible(db);
    }

    final Sql db;
    Store(Sql db) { this.db = db; }

    static void check(boolean ok, String message) {
        if (!ok) throw new IllegalArgumentException(message);
    }

    static String name(String value, int max) {
        String s = value.trim();
        check(!s.isEmpty() && s.length() <= max, "请输入 1 至 " + max + " 个字符");
        return s;
    }

    private static JSONObject read(String[] row) throws JSONException {
        return new JSONObject(row[1]).put("id", Long.parseLong(row[0]));
    }

    JSONObject get(String kind, long id) throws JSONException {
        List<String[]> rows = db.query("SELECT id,body FROM entries WHERE kind=? AND id=?", kind, Long.toString(id));
        check(!rows.isEmpty(), "记录不存在或已移除");
        return read(rows.get(0));
    }

    JSONArray list(String kind) throws JSONException {
        JSONArray result = new JSONArray();
        for (String[] row : db.query("SELECT id,body FROM entries WHERE kind=? AND state!='ignored' ORDER BY id DESC", kind))
            result.put(read(row));
        return result;
    }

    JSONObject save(String kind, JSONObject data) throws JSONException {
        String state = data.optString("state", "");
        if (data.has("id")) {
            db.exec("UPDATE entries SET body=?, state=? WHERE kind=? AND id=?",
                data.toString(), state, kind, Long.toString(data.getLong("id")));
        } else {
            db.exec("INSERT INTO entries(kind,body,state) VALUES (?,?,?)", kind, data.toString(), state);
            data.put("id", Long.parseLong(db.query("SELECT last_insert_rowid()").get(0)[0]));
        }
        return data;
    }

    void remove(String kind, long id) {
        db.exec("DELETE FROM entries WHERE kind=? AND id=?", kind, Long.toString(id));
    }

    private Object project(long id, String method, JSONObject body) throws JSONException {
        JSONObject p = id == 0 ? new JSONObject() : get("project", id);
        if (method.equals("DELETE")) {
            Backup.save(this, "project");
            JSONArray tasks = list("task");
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.getJSONObject(i);
                if (t.optLong("project_id") == id) save("task", t.put("project_id", JSONObject.NULL));
            }
            remove("project", id);
            return JSONObject.NULL;
        }
        String title = name(body.getString("name"), 50), color = body.getString("color");
        check(color.matches("#[a-fA-F0-9]{6}"), "请选择颜色");
        JSONArray projects = list("project");
        for (int i = 0; i < projects.length(); i++) {
            JSONObject other = projects.getJSONObject(i);
            check(other.getLong("id") == id || !title.equals(other.getString("name")), "项目名称已存在");
        }
        return save("project", p.put("name", title).put("color", color));
    }

    Object request(String path, String method, JSONObject body) throws JSONException {
        if (path.startsWith("/backups")) return Backup.request(this, path, method, body);
        String route = method + " " + path;
        switch (route) {
            case "GET /tasks": return list("task");
            case "POST /tasks/plan": return Tasks.plan(this, body.getJSONArray("changes"));
            case "POST /tasks": return Tasks.write(this, null, body);
            case "GET /projects": return list("project");
            case "POST /projects": return project(0, method, body);
            case "GET /focus": return list("focus");
            case "POST /focus":
                int minutes = body.getInt("minutes");
                check(minutes > 0 && minutes <= 1440, "请检查专注时长");
                return save("focus", new JSONObject().put("minutes", minutes)
                    .put("task_id", body.get("task_id")).put("finished_at", Instant.now().toString()));
            case "GET /qq/settings": return Inbox.settings(this);
            case "PUT /qq/settings": return Inbox.configure(this, body);
            case "GET /qq/summary": return Inbox.summary(this);
            case "GET /qq/inbox": return list("inbox");
            case "POST /qq/manual":
                return new JSONObject().put("result", Inbox.ingest(this, body.getString("source"),
                    body.getString("text"), Instant.now(), true));
        }
        if (route.matches("(PUT|DELETE) /projects/[1-9][0-9]*"))
            return project(Long.parseLong(path.substring(10)), method, body);
        if (route.matches("POST /qq/inbox/[1-9][0-9]*"))
            return Inbox.decide(this, Long.parseLong(path.substring(10)), body);
        if (path.matches("/tasks/[1-9][0-9]*(/restore|/purge)?")) {
            String[] parts = path.split("/");
            long id = Long.parseLong(parts[2]);
            JSONObject t = get("task", id);
            if (parts.length == 3 && t.isNull("deleted_at")) {
                if (method.equals("PATCH")) return Tasks.write(this, t, body);
                if (method.equals("DELETE")) {
                    t.remove("snoozed_until");
                    return save("task", t.put("deleted_at", Instant.now().toString()));
                }
            }
            if (parts.length == 4 && !t.isNull("deleted_at")) {
                if (parts[3].equals("restore") && method.equals("POST"))
                    return save("task", t.put("deleted_at", JSONObject.NULL));
                if (parts[3].equals("purge") && method.equals("DELETE")) {
                    Backup.save(this, "purge");
                    remove("task", id);
                    Inbox.forgetTask(this, id);
                    JSONArray sessions = list("focus");
                    for (int i = 0; i < sessions.length(); i++) {
                        JSONObject s = sessions.getJSONObject(i);
                        if (s.optLong("task_id") == id) save("focus", s.put("task_id", JSONObject.NULL));
                    }
                    return JSONObject.NULL;
                }
            }
        }
        throw new IllegalArgumentException("无法执行此操作");
    }
}
