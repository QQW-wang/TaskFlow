package local.taskflow.mobile;

import java.io.*;
import java.security.MessageDigest;
import java.util.Locale;

/** Only created for a package whose platform signature and package name were checked. */
final class UpgradeReview {
    final File staged;
    final String message;
    private final String hash;
    private boolean closed;

    UpgradeReview(File file, String oldName, long oldCode, String newName, long newCode) throws Exception {
        if (newCode <= oldCode) throw new IllegalArgumentException("请选择比当前版本更新的安装包");
        staged = file;
        hash = fingerprint(file);
        message = "包名与签名一致\n当前版本 " + oldName + " (" + oldCode + ")\n新版 " +
            newName + " (" + newCode + ")\n文件大小 " + file.length() +
            " 字节\n\nSHA-256\n" + hash +
            "\n\n请核对可信来源的校验值。继续将创建升级前快照并打开系统安装器。快照只用于数据恢复，不能回退应用版本。";
    }

    private static String fingerprint(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[32768];
            int count;
            while ((count = in.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder value = new StringBuilder();
        for (byte b : digest.digest()) value.append(String.format(Locale.ROOT, "%02x", b & 255));
        return value.toString();
    }

    interface Snapshot { void save() throws Exception; }

    synchronized void confirm(Snapshot snapshot) throws Exception {
        if (closed) throw new IllegalStateException();
        closed = true;
        try {
            if (!hash.equals(fingerprint(staged))) throw new IOException();
            snapshot.save();
        } catch (Exception e) {
            staged.delete();
            throw e;
        }
    }

    synchronized void cancel() {
        if (closed) return;
        closed = true;
        staged.delete();
    }
}
