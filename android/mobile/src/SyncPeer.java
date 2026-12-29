package local.taskflow.mobile;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.*;
import javax.net.ssl.*;
import org.json.*;
import static local.taskflow.mobile.Store.check;

/** Only fixed workspace endpoints on a pinned private IPv4 address. */
final class SyncPeer {
    private static final int LIMIT = 12 * 1024 * 1024;
    final String ip, pin, workspace, token;

    SyncPeer(String code) {
        String[] parts = code.trim().split("\\|", -1);
        check(parts.length == 5 && "tf2".equals(parts[0]) &&
            parts[1].matches("(10|192\\.168|172\\.(1[6-9]|2[0-9]|3[01]))\\..+") &&
            parts[1].matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}") &&
            parts[2].matches("[a-f0-9]{64}") && parts[3].matches("[a-f0-9]{32}") &&
            parts[4].matches("[a-zA-Z0-9_-]{43}"), "请粘贴电脑端「跨端同步」生成的完整配对码");
        for (String part : parts[1].split("\\.")) check(Integer.parseInt(part) <= 255, "局域网地址无效");
        ip = parts[1];
        pin = parts[2];
        workspace = parts[3];
        token = parts[4];
    }

    String paired(JSONObject response) throws JSONException {
        check(workspace.equals(response.getString("workspace")), "电脑账号不一致，已停止同步");
        return "tf2|" + ip + "|" + pin + "|" + workspace + "|" + response.getString("token");
    }

    interface Exchange { JSONObject send(JSONObject body) throws Exception; }

    static JSONObject probe(Exchange transport) throws Exception {
        // Older desktops may return a full snapshot. Never expose it to the UI.
        JSONObject reply = transport.send(new JSONObject()
            .put("changes", new JSONArray()).put("capabilities", true));
        String version = reply.optString("version", "");
        return new JSONObject().put("checked", System.currentTimeMillis())
            .put("version", version.matches("[0-9]{1,4}([.][0-9]{1,4}){1,2}") ? version : "")
            .put("schedule", Boolean.TRUE.equals(reply.opt("schedule")))
            .put("backup", Boolean.TRUE.equals(reply.opt("backup")))
            .put("retryChoices", Boolean.TRUE.equals(reply.opt("retry_choices")));
    }

    static JSONObject exchange(Exchange transport, JSONArray sent, JSONObject choices, String cursor)
            throws Exception {
        for (int i = 0; i < sent.length(); i++) {
            JSONObject value = sent.getJSONObject(i).optJSONObject("value");
            if (value == null || value.isNull("schedule")) continue;
            check(probe(transport).getBoolean("schedule"), "请先将电脑端升级到 2.6 再同步日程");
            break;
        }
        return transport.send(new JSONObject().put("changes", sent)
            .put("choices", choices).put("cursor", cursor));
    }

    JSONObject post(boolean pairing, JSONObject data) throws Exception {
        URL url = new URL("https://" + ip + ":8766/api/v1/sync/" + (pairing ? "connect" : "exchange"));
        return send((HttpsURLConnection) url.openConnection(Proxy.NO_PROXY), pairing, data);
    }

    void backup(String file) throws Exception {
        URL url = new URL("https://" + ip + ":8766/api/v1/sync/backup");
        upload((HttpsURLConnection) url.openConnection(Proxy.NO_PROXY), file);
    }

    void upload(HttpsURLConnection con, String file) throws Exception {
        byte[] bytes = file.getBytes(StandardCharsets.US_ASCII);
        JSONObject result = transfer(con, bytes, true, false);
        check(SyncData.digest(bytes).equals(result.optString("checksum")), "电脑未确认收到完整备份");
    }

    JSONObject send(HttpsURLConnection con, boolean pairing, JSONObject data) throws Exception {
        return transfer(con, data.toString().getBytes(StandardCharsets.UTF_8), false, pairing);
    }

    private JSONObject transfer(HttpsURLConnection con, byte[] bytes, boolean backup, boolean pairing) throws Exception {
        SSLContext ssl = SSLContext.getInstance("TLS");
        ssl.init(null, new TrustManager[]{new X509TrustManager() {
            public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                throw new CertificateException();
            }
            public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
                if (chain == null || chain.length == 0) throw new CertificateException();
                chain[0].checkValidity();
                if (!pin.equals(SyncData.digest(chain[0].getEncoded()))) throw new CertificateException();
            }
        }}, null);
        try {
            con.setSSLSocketFactory(ssl.getSocketFactory());
            con.setInstanceFollowRedirects(false);
            con.setConnectTimeout(4500);
            con.setReadTimeout(15000);
            con.setRequestMethod("POST");
            con.setRequestProperty("X-TaskFlow-Sync", token);
            con.setRequestProperty("Content-Type", backup ? "application/octet-stream" : "application/json; charset=utf-8");
            con.setDoOutput(true);
            check(bytes.length <= (backup ? 18 * 1024 * 1024 : LIMIT), "传输数据过大");
            con.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = con.getOutputStream()) { out.write(bytes); }
            int status = con.getResponseCode();
            check(status != 404 || !backup, "请将电脑端升级到 2.7 或更高版本");
            check(status != 401, pairing ? "配对码过期或已用，请重新生成" : "连接已失效，请在电脑端重新配对");
            check(status != 413, "单次同步超过 12 MB");
            check(status != 422, "请检查记录格式和长度，确认两端版本一致");
            check(status == 200, "电脑暂时无法同步，请稍后重试");
            try (InputStream in = con.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    check(out.size() + n <= LIMIT, "单次同步超过 12 MB");
                    out.write(buffer, 0, n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        } finally { con.disconnect(); }
    }
}
