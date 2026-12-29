package local.taskflow.mobile;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.*;
import java.util.Base64;
import javax.crypto.*;
import javax.crypto.spec.*;
import org.json.JSONObject;
import static local.taskflow.mobile.Store.check;

/** Same portable TFB1 format as the manual export in archive.ts. */
final class PortableBackup {
    static long nextRetry(long now, int failures) {
        if (failures <= 0) return 0;
        return now + Math.min(15, 1 << Math.min(failures - 1, 4)) * 60000L;
    }

    static boolean due(long last, long now, ZoneId zone) {
        return last <= 0 || !Instant.ofEpochMilli(last).atZone(zone).toLocalDate()
            .equals(Instant.ofEpochMilli(now).atZone(zone).toLocalDate());
    }

    static String seal(JSONObject archive, char[] password) throws Exception {
        check(password.length >= 10 && password.length <= 256, "请设置 10 至 256 位备份密码");
        int count = archive.getJSONArray("records").length();
        check(count > 0, "工作空间为空，有数据后再备份");
        byte[] plain = archive.toString().getBytes(StandardCharsets.UTF_8);
        check(count <= 20000 && plain.length <= 12 * 1024 * 1024, "备份超过 20000 条或 12 MiB");
        SecureRandom random = new SecureRandom();
        byte[] salt = new byte[16], iv = new byte[12];
        random.nextBytes(salt);
        random.nextBytes(iv);
        PBEKeySpec spec = new PBEKeySpec(password, salt, 600000, 256);
        try {
            byte[] key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
            Base64.Encoder enc = Base64.getEncoder();
            return "TFB1." + enc.encodeToString(salt) + "." + enc.encodeToString(iv)
                + "." + enc.encodeToString(cipher.doFinal(plain));
        } finally {
            spec.clearPassword();
            java.util.Arrays.fill(password, '\0');
        }
    }
}
