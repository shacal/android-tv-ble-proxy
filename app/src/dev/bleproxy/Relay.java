package dev.bleproxy;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.*;
import android.os.IBinder;
import android.os.SystemClock;
import java.io.IOException;
import java.net.*;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;

public final class Relay extends Service {
    private static volatile String state = "stopped";
    private static final Activation permit = new Activation();
    private static final AtomicLong sent = new AtomicLong();
    private static volatile long last;
    private static volatile boolean subscribed;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private volatile Proxy proxy;
    private volatile boolean stopped;
    private volatile boolean started;
    private ConnectivityManager manager;
    private static final String CHANNEL = "relay";

    static void arm() { permit.arm(SystemClock.elapsedRealtime()); }
    static void disarm() { permit.disarm(); }
    static String summary() {
        return "state=" + state + " subscribed=" + subscribed + " sent=" + sent.get()
            + " lastElapsedMs=" + last + " nowElapsedMs=" + SystemClock.elapsedRealtime();
    }

    private InetAddress localAddress() throws IOException {
        Network network = manager.getActiveNetwork();
        NetworkCapabilities caps = manager.getNetworkCapabilities(network);
        LinkProperties links = manager.getLinkProperties(network);
        if (links != null && caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                && (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    || caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI))) {
            for (LinkAddress link : links.getLinkAddresses()) {
                InetAddress address = link.getAddress();
                if (address instanceof Inet4Address && address.isSiteLocalAddress()) return address;
            }
        }
        throw new IOException();
    }

    private void reset() {
        Proxy server = proxy;
        if (server != null) server.close();
    }

    private final ConnectivityManager.NetworkCallback changes = new ConnectivityManager.NetworkCallback() {
        public void onLost(Network network) { reset(); }
        public void onLinkPropertiesChanged(Network network, LinkProperties links) {
            Proxy server = proxy;
            if (server != null && links.getLinkAddresses().stream()
                    .noneMatch(link -> link.getAddress().equals(server.address()))) server.close();
        }
    };

    private void run() {
        if (stopped) return;
        try {
            state = "waiting_network";
            InetAddress address = localAddress();
            state = "checking_pairing";
            Pairing pairing = Pairing.load(this, false);
            if (pairing == null) throw new IOException();
            state = "binding";
            try (Proxy server = new Proxy(address, 6053, pairing.key, pairing.id,
                    new Receiver(this, this::reset) {
                        public void subscription(boolean value) { subscribed = value; }
                        public void delivered() {
                            last = SystemClock.elapsedRealtime();
                            sent.incrementAndGet();
                        }
                    })) {
                proxy = server;
                if (stopped || !address.equals(localAddress())) return;
                state = "listening";
                server.serve();
            } finally {
                Arrays.fill(pairing.key, (byte) 0);
                proxy = null;
                subscribed = false;
            }
        } catch (Exception | LinkageError error) {
            if (!stopped) state = "retry_" + state;
        } finally {
            if (!stopped) {
                try { worker.schedule(this::run, 10, TimeUnit.SECONDS); }
                catch (RejectedExecutionException ignored) {}
            }
        }
    }

    public int onStartCommand(Intent intent, int flags, int id) {
        if (started) return START_STICKY;
        boolean authorized = intent == null || permit.consume(SystemClock.elapsedRealtime());
        if (!authorized || !Pairing.enabled(this) || checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN)
                != PackageManager.PERMISSION_GRANTED) {
            stopSelf();
            return START_NOT_STICKY;
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "BLE forwarding",
            NotificationManager.IMPORTANCE_LOW));
        startForeground(1, new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_status)
            .setContentTitle("BLE proxy enabled").build());
        started = true;
        manager = getSystemService(ConnectivityManager.class);
        manager.registerDefaultNetworkCallback(changes);
        worker.execute(this::run);
        return START_STICKY;
    }

    public IBinder onBind(Intent intent) { return null; }

    public void onDestroy() {
        stopped = true;
        if (manager != null) manager.unregisterNetworkCallback(changes);
        reset();
        worker.shutdownNow();
        state = "stopped";
        super.onDestroy();
    }
}
