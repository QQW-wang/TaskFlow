package local.taskflow.mobile;

import java.io.*;
import java.nio.file.*;
import java.util.concurrent.atomic.AtomicInteger;

public final class UpgradeReviewTest {
    public static void main(String[] args) throws Exception {
        Path apk = Paths.get(args[0]);
        String checksum = new String(Files.readAllBytes(Paths.get(args[0] + ".sha256")), "US-ASCII").trim();
        Path copy = Files.createTempFile(Paths.get(".tmp"), "review-", ".apk");
        AtomicInteger saves = new AtomicInteger();
        try {
            Files.copy(apk, copy, StandardCopyOption.REPLACE_EXISTING);
            for (int version : new int[]{12, 13}) {
                try {
                    new UpgradeReview(copy.toFile(), "3.2", 13, "旧版本", version);
                    throw new AssertionError();
                } catch (IllegalArgumentException expected) {}
            }
            UpgradeReview first = review(copy);
            assert checksum.equals(first.message.split("SHA-256\\n")[1].substring(0,64) + "  " + apk.getFileName());
            assert first.message.contains("3.2 (13)") && first.message.contains("3.3 (14)");
            first.cancel();
            assert !Files.exists(copy);
            try { first.confirm(saves::incrementAndGet); throw new AssertionError(); }
            catch (IllegalStateException expected) {}
            Files.copy(apk, copy);
            UpgradeReview changed = review(copy);
            Files.write(copy, new byte[]{1}, StandardOpenOption.APPEND);
            try { changed.confirm(saves::incrementAndGet); throw new AssertionError(); }
            catch (IOException expected) {}
            assert !Files.exists(copy) && saves.get() == 0;
            Files.copy(apk, copy);
            try { review(copy).confirm(() -> { throw new IOException(); }); throw new AssertionError(); }
            catch (IOException expected) {}
            assert !Files.exists(copy);
            Files.copy(apk, copy);
            UpgradeReview ok = review(copy);
            ok.confirm(saves::incrementAndGet);
            try { ok.confirm(saves::incrementAndGet); throw new AssertionError(); }
            catch (IllegalStateException expected) {}
            assert Files.exists(copy) && saves.get() == 1;
            System.out.println("APK checksum, version gate, cancellation, changed file and snapshot checks OK");
        } finally { Files.deleteIfExists(copy); }
    }
    static UpgradeReview review(Path file) throws Exception {
        return new UpgradeReview(file.toFile(), "3.2", 13, "3.3", 14);
    }
}
