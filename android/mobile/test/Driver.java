package local.taskflow.mobile;

import java.io.*;
import java.time.Instant;
import java.util.*;
import org.json.*;

/** Run the APK's core code on a JVM. The Node test process supplies a disposable SQLite database. */
public final class Driver implements Store.Sql {
    private final Capture.Probe probe = new Capture.Probe();
    private final BufferedReader input = new BufferedReader(new InputStreamReader(System.in, "UTF-8"));
    private final PrintWriter output = new PrintWriter(new OutputStreamWriter(System.out, "UTF-8"), true);
    Driver() throws IOException {}

    @Override public void exec(String sql, String... params) { query(sql, params); }

    @Override public List<String[]> query(String sql, String... params) {
        try {
            output.println(new JSONObject().put("sql", sql).put("params", new JSONArray(Arrays.asList(params))));
            JSONArray data = new JSONArray(input.readLine());
            List<String[]> rows = new ArrayList<>();
            for (int i = 0; i < data.length(); i++) {
                JSONArray values = data.getJSONArray(i);
                String[] row = new String[values.length()];
                for (int j = 0; j < row.length; j++) row[j] = values.getString(j);
                rows.add(row);
            }
            return rows;
        } catch (Exception e) { throw new IllegalStateException(e); }
    }

    private Object evaluate(JSONObject request) throws Exception {
        String path = request.getString("path");
        JSONObject data = request.getJSONObject("data");
        Store store = new Store(this);
        switch (path) {
            case "upgrade": Store.upgrade(this, data.optInt("from", 1)); return true;
            case "create": Store.create(this); return true;
            case "seal": return PortableBackup.seal(Backup.current(store),data.getString("password").toCharArray());
            case "upgradePoint": return Backup.save(store,"upgrade");
            case "retry": return PortableBackup.nextRetry(0, data.getInt("failures"));
            case "due": return PortableBackup.due(data.getLong("last"),data.getLong("now"),java.time.ZoneId.of("Asia/Shanghai"));
            case "changes": return SyncData.changes(store);
            case "pending": return SyncData.pending(store);
            case "apply": return SyncData.apply(store, data.getJSONArray("sent"), data.getJSONArray("records"));
            case "peer": return new SyncPeer(data.getString("code")).ip;
            case "simulateExchange":
                JSONArray requests = new JSONArray();
                boolean blocked = false;
                try {
                    SyncPeer.exchange(body -> {
                        requests.put(body);
                        return data.getJSONObject("response");
                    }, SyncData.changes(store), new JSONObject(), null);
                } catch (IllegalArgumentException e) { blocked = true; }
                return new JSONObject().put("requests", requests).put("blocked", blocked);
            case "loopback":
                SyncPeer peer = new SyncPeer(data.getString("code"));
                boolean pairing = data.getBoolean("pairing");
                java.net.URL url = new java.net.URL("https://127.0.0.1:" + data.getInt("port")
                    + "/api/v1/sync/" + (data.has("file") ? "backup" : pairing ? "connect" : "exchange"));
                javax.net.ssl.HttpsURLConnection connection =
                    (javax.net.ssl.HttpsURLConnection)url.openConnection(java.net.Proxy.NO_PROXY);
                if (data.has("file")) {
                    peer.upload(connection, data.getString("file"));
                    return true;
                }
                if (data.optBoolean("probe"))
                    return SyncPeer.probe(body -> peer.send(connection, false, body));
                JSONObject reply = peer.send(connection, pairing, data.getJSONObject("body"));
                return pairing ? peer.paired(reply) : reply;
            case "notification":
                return Reminders.action(store, data.getLong("id"), data.getLong("stamp"),
                    data.getBoolean("complete"), data.getLong("now"));
            case "alarmRetry": return Reminders.retryDelay(data.getInt("attempts"));
            case "alarms":
                Reminders plan = Reminders.collect(store, data.getLong("now"), data.optInt("interval", 0));
                return new JSONObject().put("count", plan.count).put("next", plan.next);
            case "parse": return Rules.extract(data.getString("text"), Instant.parse(data.getString("received")));
            case "probe":
                long now = data.getLong("now");
                if (data.has("start")) probe.reset(data.getBoolean("start"), now);
                if (data.optBoolean("lost")) probe.disconnected(now);
                return probe.status(data.optBoolean("granted", true), now);
            case "capture":
                long posted = data.optLong("posted", System.currentTimeMillis());
                Capture batch = new Capture(data.getString("title"), posted);
                if (data.has("body")) batch.expanded(data.getString("body"));
                if (data.has("messages")) {
                    JSONArray messages = data.getJSONArray("messages");
                    batch.lines = data.optBoolean("lines");
                    for (int i = 0; i < messages.length(); i++) {
                        JSONObject m = messages.getJSONObject(i);
                        batch.add(m.getString("text"), m.optLong("time"));
                    }
                }
                long ticket = probe.ticket(data.optLong("now", posted));
                String outcome = batch.process(store, ignored -> {});
                if (data.optBoolean("restart")) probe.reset(true, posted);
                probe.record(ticket, batch);
                return outcome;
            case "event":
                return Inbox.ingest(store, data.getString("source"), data.getString("text"),
                    Instant.now().minusSeconds(data.optLong("age")), false);
            default: return store.request(path, request.getString("method"), data);
        }
    }

    private void loop() throws Exception {
        String line;
        while ((line = input.readLine()) != null) {
            JSONObject result = new JSONObject();
            try {
                Object value = evaluate(new JSONObject(line));
                result.put("data", value == null ? JSONObject.NULL : value);
            } catch (Exception e) { result.put("error", e.toString()); }
            output.println(result);
        }
    }

    public static void main(String[] args) throws Exception { new Driver().loop(); }
}
