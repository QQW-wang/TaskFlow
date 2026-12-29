package local.taskflow.mobile;

/** Connection lifecycle only. A grant or successful binder request is not a connection. */
final class ListenerLink {
    interface Platform {
        boolean granted();
        void bind(boolean reset);
        void later(Runnable callback, int delayMs);
    }

    private long generation;
    private Object owner;
    private String phase = "idle";
    private String stage = "initial";
    private int attempts;
    private boolean repair;

    synchronized String phase() { return phase; }
    synchronized String stage() { return stage; }
    synchronized int attempts() { return attempts; }
    synchronized boolean repairing() { return repair; }
    synchronized boolean canRetry() {
        return !repair && (phase.equals("timeout") || phase.equals("failed"));
    }

    synchronized void created(Object service) {
        if (service != owner && phase.equals("connected")) phase = "idle";
        owner = service;
        stage = "created";
    }

    synchronized void bound(Object service) {
        if (service == owner) stage = "bound";
    }

    synchronized void connected(Object service) {
        if (service != owner) return;
        generation++;
        stage = "connected";
        phase = "connected";
        repair = false;
    }

    synchronized boolean lost(Object service, boolean destroyed) {
        if (service != owner) return false;
        if (destroyed) owner = null;
        stage = destroyed ? "destroyed" : "disconnected";
        // Unbinding during repair may deliver both callbacks. Keep the pending retry.
        if (phase.equals("waiting")) return false;
        boolean wasConnected = phase.equals("connected");
        if (wasConnected) phase = "idle";
        return wasConnected;
    }

    synchronized void revoked() {
        generation++;
        phase = "idle";
        stage = "initial";
        repair = false;
        attempts = 0;
    }

    synchronized void start(Platform system, boolean reset) {
        if (phase.equals("waiting") || phase.equals("connected")) return;
        attempts = 0;
        repair = reset;
        attempt(system, ++generation);
    }

    private synchronized void attempt(Platform system, long ticket) {
        if (ticket != generation) return;
        try {
            if (!system.granted()) { revoked(); return; }
            if (attempts >= 2) {
                phase = "timeout";
                return;
            }
            phase = "waiting";
            attempts++;
            system.bind(repair && attempts == 1);
            if (ticket == generation) system.later(() -> attempt(system, ticket), 5000);
        } catch (SecurityException denied) {
            phase = "denied";
        } catch (RuntimeException failure) {
            phase = "failed";
        }
    }
}
