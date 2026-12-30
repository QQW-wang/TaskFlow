package local.taskflow.mobile;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.json.*;
import static local.taskflow.mobile.Store.check;

final class Backup {
    static void create(Store.Sql db) {
        db.exec("CREATE TABLE backups(id INTEGER PRIMARY KEY AUTOINCREMENT, reason TEXT NOT NULL, " +
            "created INTEGER NOT NULL, tasks INTEGER NOT NULL, checksum TEXT NOT NULL)");
        // Keep each cursor row small even when the complete archive exceeds a CursorWindow.
        db.exec("CREATE TABLE backup_parts(backup INTEGER, part INTEGER, body TEXT, PRIMARY KEY(backup,part))");
    }

    static JSONObject current(Store store) throws JSONException {
        return new JSONObject().put("format", 1).put("created", System.currentTimeMillis())
            .put("records", SyncData.records(store, true));
    }

    private static String checksum(String text) {
        return SyncData.digest(text.getBytes(StandardCharsets.UTF_8));
    }

    private static void remove(Store.Sql db, String id) {
        db.exec("DELETE FROM backup_parts WHERE backup=?", id);
        db.exec("DELETE FROM backups WHERE id=?", id);
    }

    static long save(Store store, String reason) throws JSONException {
        Store.Sql db = store.db;
        if ("daily".equals(reason)) {
            LocalDate today = LocalDate.now();
            for (String[] row : db.query("SELECT id,created FROM backups WHERE reason='daily' ORDER BY id")) {
                LocalDate day = Instant.ofEpochMilli(Long.parseLong(row[1])).atZone(ZoneId.systemDefault()).toLocalDate();
                if (day.isBefore(today.minusDays(6))) remove(db, row[0]);
                if (day.equals(today)) return Long.parseLong(row[0]);
            }
        }
        JSONObject archive = current(store);
        JSONArray records = archive.getJSONArray("records");
        int tasks = 0;
        for (int i=0; i<records.length(); i++)
            if (records.getJSONObject(i).getString("kind").equals("task")) tasks++;
        String text = archive.toString();
        db.exec("INSERT INTO backups(reason,created,tasks,checksum) VALUES(?,?,?,?)",
            reason, archive.getString("created"), Integer.toString(tasks), checksum(text));
        String id = db.query("SELECT last_insert_rowid()").get(0)[0];
        for (int start=0, part=0; start<text.length(); part++) {
            int end = Math.min(start+100000, text.length());
            if (Character.isHighSurrogate(text.charAt(end-1))) end--;
            db.exec("INSERT INTO backup_parts VALUES(?,?,?)", id, Integer.toString(part), text.substring(start,end));
            start = end;
        }
        if (!reason.equals("daily")) {
            String group = reason.equals("manual") ? "reason='manual'" :
                reason.equals("sync") ? "reason='sync'" : reason.equals("upgrade") ? "reason='upgrade'" :
                "reason NOT IN ('daily','manual','sync','upgrade')";
            for (String[] row : db.query("SELECT id FROM backups WHERE " + group + " ORDER BY id DESC LIMIT -1 OFFSET 7"))
                remove(db, row[0]);
        }
        return Long.parseLong(id);
    }

    static void validate(Store store, String kind, JSONObject v) throws JSONException {
        if (kind.equals("project")) {
            Store.name(v.getString("name"), 50);
            check(v.getString("color").matches("#[a-fA-F0-9]{6}"), "项目颜色错误");
        } else if (kind.equals("task")) {
            Tasks.validate(store, v);
            check(v.getString("previous_status").matches("todo|in_progress|done"), "任务状态错误");
            Instant.parse(v.getString("created_at"));
            for (String field : new String[]{"completed_at","deleted_at"})
                if (!v.isNull(field)) Instant.parse(v.getString(field));
            v.getDouble("sort_order");
        } else {
            check(v.getInt("minutes")>0 && v.getInt("minutes")<=1440, "专注时间错误");
            Instant.parse(v.getString("finished_at"));
        }
    }

    private static JSONObject restore(Store store, JSONObject input) throws JSONException {
        JSONObject archive = input.getJSONObject("archive");
        String mode = input.getString("mode");
        check(archive.getInt("format")==1 && mode.matches("merge|replace"), "不支持的备份版本");
        if ("replace".equals(mode) && input.has("baseline")) {
            check(checksum(SyncData.records(store,true).toString()).equals(input.getString("baseline")),
                "确认后本机数据已变化，已停止替换，请重新核对");
        }
        JSONArray incoming = archive.getJSONArray("records");
        check(incoming.length()<=20000, "备份记录过多");
        JSONArray result = mode.equals("merge") ? SyncData.records(store,true) : new JSONArray();
        Set<String> existing = new HashSet<>(), names = new HashSet<>(), seen = new HashSet<>();
        for (int i=0; i<result.length(); i++) {
            JSONObject r = result.getJSONObject(i);
            existing.add(r.getString("kind")+r.getString("uid"));
            if ("project".equals(r.getString("kind"))) names.add(r.getJSONObject("value").getString("name"));
        }
        int added=0;
        for (int i=0; i<incoming.length(); i++) {
            JSONObject r=incoming.getJSONObject(i);
            String kind=r.getString("kind"), key=kind+r.getString("uid");
            check(seen.add(key), "备份记录重复");
            if (existing.contains(key)) continue;
            JSONObject value=r.getJSONObject("value");
            if (kind.equals("project")) {
                String name=value.getString("name"), candidate=name;
                for (int n=1; !names.add(candidate); n++) {
                    check(mode.equals("merge"), "项目名称重复");
                    String suffix="（恢复"+n+"）";
                    candidate=name.substring(0,Math.min(name.length(),50-suffix.length()))+suffix;
                }
                value.put("name",candidate);
            }
            result.put(r);
            added++;
        }
        if (added>0 || mode.equals("replace")) {
            save(store,"restore");
            SyncData.write(store,new JSONArray(),result,true);
        }
        return new JSONObject().put("changed",added);
    }

    static Object request(Store store, String path, String method, JSONObject data) throws JSONException {
        Store.Sql db=store.db;
        switch (method+" "+path) {
            case "GET /backups":
                JSONArray list=new JSONArray();
                for (String[] r:db.query("SELECT id,created,reason,tasks FROM backups ORDER BY id DESC"))
                    list.put(new JSONObject().put("id",Long.parseLong(r[0])).put("created",Long.parseLong(r[1]))
                        .put("reason",r[2]).put("tasks",Integer.parseInt(r[3])));
                return list;
            case "GET /backups/current": return current(store);
            case "GET /backups/baseline":
                JSONObject snapshot=current(store);
                return new JSONObject().put("archive",snapshot)
                    .put("baseline",checksum(snapshot.getJSONArray("records").toString()));
            case "POST /backups/save": return new JSONObject().put("id",save(store,"manual"));
            case "POST /backups/save?daily=true": return new JSONObject().put("id",save(store,"daily"));
            case "POST /backups/restore": return restore(store,data);
        }
        check(path.matches("/backups/[1-9][0-9]*"),"无效备份");
        String id=path.substring(9);
        if (method.equals("DELETE")) { remove(db,id); return JSONObject.NULL; }
        check(method.equals("GET"),"不支持的操作");
        List<String[]> rows=db.query("SELECT checksum FROM backups WHERE id=?",id);
        check(!rows.isEmpty(),"备份不存在");
        StringBuilder text=new StringBuilder();
        for (String[] r:db.query("SELECT body FROM backup_parts WHERE backup=? ORDER BY part",id)) text.append(r[0]);
        check(rows.get(0)[0].equals(checksum(text.toString())),"备份校验失败");
        return new JSONObject(text.toString());
    }
}
