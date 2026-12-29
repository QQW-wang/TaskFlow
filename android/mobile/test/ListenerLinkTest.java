package local.taskflow.mobile;

import java.util.ArrayDeque;

/** Android-free tests with deterministic service callbacks, permission changes and timers. */
public final class ListenerLinkTest implements ListenerLink.Platform {
    final ListenerLink link = new ListenerLink();
    final ArrayDeque<Runnable> timeouts = new ArrayDeque<>();
    boolean access;
    RuntimeException failure;
    int requests, resets;

    public boolean granted() { return access; }
    public void bind(boolean reset) {
        if (failure != null) throw failure;
        requests++;
        if (reset) resets++;
    }
    public void later(Runnable callback, int delayMs) {
        assert delayMs == 5000;
        timeouts.add(callback);
    }

    void run() {
        link.start(this, false);
        assert link.phase().equals("idle") && requests == 0;
        access = true;
        link.start(this, false);
        link.start(this, true);
        assert link.phase().equals("waiting") && requests == 1 && resets == 0;
        timeouts.remove().run();
        assert requests == 2 && link.attempts() == 2;
        timeouts.remove().run();
        assert link.phase().equals("timeout") && timeouts.isEmpty();
        assert link.stage().equals("initial");
        assert link.canRetry();

        Object first = new Object();
        link.start(this, true);
        assert link.repairing() && resets == 1;
        link.created(first);
        link.bound(first);
        assert link.stage().equals("bound") && link.phase().equals("waiting");
        timeouts.remove().run();
        assert resets == 1 && requests == 4;
        link.connected(first);
        timeouts.remove().run();
        link.start(this, true);
        assert link.phase().equals("connected") && requests == 4;

        assert link.lost(first, false);
        link.start(this, false);
        assert !link.lost(first, true);
        Object second = new Object();
        link.created(second);
        link.connected(second);
        assert !link.lost(first, true);
        timeouts.remove().run();
        assert link.phase().equals("connected") && requests == 5;

        assert link.lost(second, true);
        link.start(this, false);
        access = false;
        timeouts.remove().run();
        assert requests == 6 && link.phase().equals("idle");
        link.start(this, true);
        assert resets == 1;

        access = true;
        failure = new SecurityException();
        link.start(this, false);
        assert link.phase().equals("denied");
        assert !link.canRetry();
        failure = new IllegalStateException();
        link.start(this, true);
        assert link.phase().equals("failed");
        failure = null;
        link.start(this, true);
        timeouts.remove().run();
        timeouts.remove().run();
        assert link.phase().equals("timeout") && link.repairing();
        assert !link.canRetry();
        link.created(second);
        link.connected(second);
        assert link.phase().equals("connected");
        link.revoked();
        assert link.phase().equals("idle");
    }

    void revokeDuringRepair() {
        access = true;
        link.start(this, true);
        Object service = new Object();
        link.created(service);
        link.bound(service);
        assert requests == 1 && resets == 1 && link.repairing();

        // The settings screen observes revocation before the retry timer fires.
        access = false;
        link.revoked();
        assert link.phase().equals("idle") && link.stage().equals("initial");
        assert !link.repairing() && link.attempts() == 0;
        assert !link.lost(service, true);

        access = true;
        link.start(this, false);
        timeouts.remove().run(); // Old repair timer must not consume the new retry.
        assert requests == 2 && resets == 1 && timeouts.size() == 1;
        assert link.phase().equals("waiting") && link.attempts() == 1;
        timeouts.remove().run();
        assert requests == 3 && link.attempts() == 2;
        Object replacement = new Object();
        link.created(replacement);
        link.bound(replacement);
        link.connected(replacement);
        timeouts.remove().run();
        assert link.phase().equals("connected") && timeouts.isEmpty();
    }

    void reconnectAfterTimeout() {
        access = true;
        Object service = new Object();
        link.created(service);
        link.bound(service);
        link.connected(service);
        assert link.lost(service, false);
        link.start(this, false);
        timeouts.remove().run();
        timeouts.remove().run();
        assert link.phase().equals("timeout") && link.stage().equals("disconnected");
        // A delayed confirmation can arrive without another onCreate.
        link.bound(service);
        link.connected(service);
        link.start(this, true);
        assert link.phase().equals("connected") && link.stage().equals("connected");
        assert requests == 2 && resets == 0 && timeouts.isEmpty();
    }

    void replacementWithoutDestroy() {
        Object old = new Object(), current = new Object();
        link.created(old);
        link.connected(old);
        link.created(current);
        link.connected(old);
        assert !link.phase().equals("connected");
        assert !link.lost(old, true);
        link.connected(current);
        assert link.phase().equals("connected");
    }

    public static void main(String[] args) {
        new ListenerLinkTest().replacementWithoutDestroy();
        new ListenerLinkTest().run();
        new ListenerLinkTest().revokeDuringRepair();
        new ListenerLinkTest().reconnectAfterTimeout();
        System.out.println("Notification listener lifecycle OK");
    }
}
