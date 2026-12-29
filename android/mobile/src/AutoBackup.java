package local.taskflow.mobile;

import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.security.keystore.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.ZoneId;
import java.util.Base64;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;
import static local.taskflow.mobile.Store.check;

/** A foreground check starts at most one job. No I/O on the WebView thread. */
final class AutoBackup {
    private static final String ALIAS = "taskflow.auto.backup";
    private static final Executor worker = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean busy = new AtomicBoolean();
    private static final int GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("portable-backups", Context.MODE_PRIVATE);
    }

    static String status(Context c) {
        SharedPreferences p = prefs(c);
        try {
            return new JSONObject().put("busy", busy.get()).put("selected", p.contains("tree"))
                .put("directory",p.getString("directory",""))
                .put("folder", p.getBoolean("folder",false)).put("pc", p.getBoolean("pc",false))
                .put("savedFolder",p.getLong("savedFolder",0)).put("savedPc",p.getLong("savedPc",0))
                .put("retry",p.getLong("retry",0)).put("error",p.getString("error","")).toString();
        } catch (JSONException e) { return "{}"; }
    }

    private static void release(Context c, String tree) {
        if (tree != null) try {
            c.getContentResolver().releasePersistableUriPermission(Uri.parse(tree), GRANT);
        } catch (RuntimeException ignored) { /* permission already lost */ }
    }

    static void choose(Context c, Uri uri, int flags) {
        check(busy.compareAndSet(false,true), "正在备份，请稍后重试");
        try { select(c,uri,flags); }
        finally { busy.set(false); }
    }

    private static void select(Context c, Uri uri, int flags) {
        check(uri != null && "content".equals(uri.getScheme()) && DocumentsContract.isTreeUri(uri)
            && (flags & GRANT) == GRANT, "请选择允许读写的目录");
        c.getContentResolver().takePersistableUriPermission(uri, GRANT);
        SharedPreferences p = prefs(c);
        String old = p.getString("tree", null);
        String label="已授权目录";
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(uri, DocumentsContract.getTreeDocumentId(uri));
        try (Cursor rows=c.getContentResolver().query(parent,
                new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME},null,null,null)) {
            if (rows!=null && rows.moveToFirst() && !rows.isNull(0)) label=rows.getString(0);
        } catch (RuntimeException ignored) { /* Some providers supply no display name. */ }
        SharedPreferences.Editor edit=p.edit().putString("tree",uri.toString()).putString("directory",label)
            .remove("folder").remove("savedFolder").remove("error");
        if (!p.getBoolean("pc",false)) edit.remove("secret").remove("iv");
        edit.apply();
        if (!uri.toString().equals(old)) release(c, old);
    }

    static void unpair(Context c) {
        SharedPreferences p = prefs(c);
        SharedPreferences.Editor e = p.edit().remove("pc").remove("binding").remove("savedPc");
        if (!p.getBoolean("folder",false)) e.remove("secret").remove("iv").remove("error");
        e.apply();
    }

    private static SecretKey deviceKey(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (create && !store.containsAlias(ALIAS)) {
            KeyGenerator gen = KeyGenerator.getInstance("AES","AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
            return gen.generateKey();
        }
        return (SecretKey)store.getKey(ALIAS,null);
    }

    private static String binding(SyncPeer peer) {
        return SyncData.digest(peer.token.getBytes(StandardCharsets.US_ASCII));
    }

    private static void enable(Context c, JSONObject config) throws Exception {
        SharedPreferences p = prefs(c);
        String password = config.getString("password");
        check(password.length() >= 10 && password.length() <= 256, "请设置 10 至 256 位备份密码");
        boolean folder = config.getBoolean("folder"), pc = config.getBoolean("pc");
        check(folder || pc, "请选择一个备份位置");
        check(!folder || p.contains("tree"), "请先选择备份目录");
        String token = pc ? binding(WorkspaceSync.backupPeer(c)) : null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, deviceKey(true));
        byte[] encrypted = cipher.doFinal(password.getBytes(StandardCharsets.UTF_8));
        check(p.edit().putString("iv",Base64.getEncoder().encodeToString(cipher.getIV()))
            .putString("secret",Base64.getEncoder().encodeToString(encrypted))
            .putBoolean("folder",folder).putBoolean("pc",pc).putString("binding",token)
            .remove("savedFolder").remove("savedPc").remove("retry").remove("failures").remove("error").commit(),
            "无法保存设置，请检查剩余空间");
    }

    private static char[] password(SharedPreferences p) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,deviceKey(false),
            new GCMParameterSpec(128,Base64.getDecoder().decode(p.getString("iv",""))));
        return new String(cipher.doFinal(Base64.getDecoder().decode(p.getString("secret",""))),
            StandardCharsets.UTF_8).toCharArray();
    }

    private static void write(Context c, Uri tree, String text, long now) throws Exception {
        ContentResolver resolver = c.getContentResolver();
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        Uri file = DocumentsContract.createDocument(resolver,parent,"application/octet-stream",
            "TaskFlow-" + now + ".tfbackup");
        if (file == null) throw new IOException();
        byte[] bytes = text.getBytes(StandardCharsets.US_ASCII);
        try (OutputStream out = resolver.openOutputStream(file,"w")) { out.write(bytes); }
        // A provider can truncate a file without failing close. Verify before recording success.
        try (InputStream in = resolver.openInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] chunk = new byte[16384];
            int size = 0, n;
            while ((n=in.read(chunk)) != -1) {
                size += n;
                if (size > bytes.length) throw new IOException();
                digest.update(chunk,0,n);
            }
            if (size != bytes.length || !MessageDigest.isEqual(digest.digest(),
                MessageDigest.getInstance("SHA-256").digest(bytes))) throw new IOException();
        }
    }

    private static boolean due(SharedPreferences p, String key, long now) {
        return PortableBackup.due(p.getLong(key,0),now,ZoneId.systemDefault());
    }

    static void command(Context context, String action, String input) {
        Context c = context.getApplicationContext();
        SharedPreferences p = prefs(c);
        boolean auto = "check".equals(action);
        long now = System.currentTimeMillis();
        long retry = p.getLong("retry",0);
        if (auto && ((retry > now && retry - now <= 900000L) ||
            ((!p.getBoolean("folder",false) || !due(p,"savedFolder",now)) &&
             (!p.getBoolean("pc",false) || !due(p,"savedPc",now))))) return;
        if (!busy.compareAndSet(false,true)) return;
        worker.execute(() -> {
            try {
                if ("stop".equals(action)) {
                    String tree = p.getString("tree",null);
                    check(p.edit().clear().commit(), "无法清除设置");
                    release(c,tree);
                    return;
                }
                if ("enable".equals(action)) enable(c,new JSONObject(input));
                else if (!auto && !"now".equals(action)) return;
                boolean folder = p.getBoolean("folder",false) && (!auto || due(p,"savedFolder",now));
                boolean pc = p.getBoolean("pc",false) && (!auto || due(p,"savedPc",now));
                if (!folder && !pc) return;
                JSONObject snapshot = Database.open(c).transaction(Backup::current);
                String text = PortableBackup.seal(snapshot,password(p));
                String problem = "";
                if (folder) try {
                    write(c,Uri.parse(p.getString("tree","")),text,now);
                    p.edit().putLong("savedFolder",now).apply();
                } catch (Exception e) { problem = "目录写入或回读失败，请检查空间和目录授权。"; }
                if (pc && p.getBoolean("pc",false)) try {
                    SyncPeer peer = WorkspaceSync.backupPeer(c);
                    check(binding(peer).equals(p.getString("binding","")), "电脑配对已变更，请重新开启备份");
                    peer.backup(text);
                    p.edit().putLong("savedPc",now).apply();
                } catch (IllegalArgumentException e) { problem += e.getMessage(); }
                catch (Exception e) { problem += "电脑未确认收件，请检查配对、网络和电脑服务。"; }
                feedback(p,problem);
            } catch (IllegalArgumentException e) {
                feedback(p,e.getMessage());
            } catch (Exception e) {
                feedback(p,"备份未完成，请检查空间或重新设置备份密码");
            } finally { busy.set(false); }
        });
    }

    private static void feedback(SharedPreferences p, String error) {
        int failures = error.isEmpty() ? 0 : Math.min(5, p.getInt("failures", 0) + 1);
        p.edit().putString("error",error).putInt("failures", failures)
            .putLong("retry", PortableBackup.nextRetry(System.currentTimeMillis(), failures)).apply();
    }
}
