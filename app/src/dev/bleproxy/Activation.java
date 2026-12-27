package dev.bleproxy;

import java.util.concurrent.atomic.AtomicLong;

/** Only an Android shell request or an internal system receiver may arm a start. */
final class Activation {
    private final AtomicLong until = new AtomicLong();

    static void requireShell(int uid, String mode) {
        if (uid != 2000 || !"r".equals(mode)) throw new SecurityException();
    }

    void arm(long now) { until.set(now + 120_000L); }
    void disarm() { until.set(0); }
    boolean consume(long now) { return until.getAndSet(0) > now; }
}
