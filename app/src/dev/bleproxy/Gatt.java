package dev.bleproxy;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import static dev.bleproxy.GattWire.*;

/** One authenticated API session, one peripheral and one outstanding ATT operation. */
final class Gatt implements AutoCloseable {
    interface Factory { Link create(long address, int addressType); }
    interface Link {
        void open(Events events);
        int begin(Request request);
        void close();
    }
    interface Events {
        void ready(int mtu, List<byte[]> services);
        void complete(int type, int handle, int status, byte[] value);
        void changed(int handle, byte[] value);
        void lost(int status);
    }

    static final int INVALID = 1, DENIED = 8, UNSUPPORTED = 6, BUSY = 132, TIMEOUT = 8, FAILED = 133;
    private final Factory factory;
    private final Consumer<byte[]> output;
    private final ScheduledExecutorService timer;
    private final int timeoutMs;
    private final Queue<Request> queue = new ArrayDeque<>();
    private boolean watching, closed;
    private Peer peer;
    private ScheduledFuture<?> timeout;
    private Request pending;

    Gatt(Factory factory, Consumer<byte[]> output, ScheduledExecutorService timer, int timeoutMs) {
        this.factory = factory;
        this.output = output;
        this.timer = timer;
        this.timeoutMs = timeoutMs;
    }

    private void publish() {
        if (watching && !closed) output.accept(factory == null ? Wire.empty(81) : slots(peer == null ? 0 : peer.address));
    }

    synchronized void accept(int type, ByteBuffer data) throws IOException {
        if (closed) return;
        if (type == SLOTS) {
            watching = true;
            publish();
            return;
        }
        Request r = parse(type, data);
        if (type == DEVICE) {
            device(r);
        } else if (peer == null || peer.address != r.address || peer.services == null) {
            error(r, DENIED);
        } else if (type == SERVICES) {
            for (byte[] service : peer.services)
                output.accept(new Wire().number(1, r.address).data(2, service).frame(71));
            output.accept(response(72, r.address, 0, null, 0));
        } else if (r.handle == 0) {
            error(r, INVALID);
        } else if (queue.size() >= 16) {
            error(r, BUSY);
        } else {
            queue.add(r);
            pump();
        }
    }

    private void device(Request r) {
        if (r.handle == DISCONNECT) {
            if (peer != null && peer.address == r.address) release(0);
            else output.accept(connection(r.address, 0, 0));
            return;
        }
        if (r.handle == 2 || r.handle == 3 || r.handle == 6) {
            int id = r.handle == 2 ? 85 : r.handle == 3 ? 86 : 88;
            output.accept(response(id, r.address, 0, null, UNSUPPORTED));
            return;
        }
        if (factory == null || (r.handle != CONNECT && r.handle != CONNECT_CACHED)) {
            output.accept(connection(r.address, 0, FAILED));
            return;
        }
        if (peer != null) {
            if (peer.address != r.address) output.accept(connection(r.address, 0, BUSY));
            else if (peer.services != null) output.accept(connection(r.address, peer.mtu, 0));
            return;
        }
        try {
            Link link = factory.create(r.address, r.addressType);
            if (link == null) {
                output.accept(connection(r.address, 0, FAILED));
                return;
            }
            peer = new Peer(r.address, link);
            publish();
            arm(peer, null, timeoutMs * 2);
            link.open(peer);
        } catch (RuntimeException error) {
            if (peer == null) output.accept(connection(r.address, 0, FAILED));
            else release(FAILED);
        }
    }

    private void arm(Peer expected, Request op, int millis) {
        timeout = timer.schedule(() -> {
            synchronized (Gatt.this) {
                if (peer == expected && pending == op && (op != null || peer.services == null))
                    release(TIMEOUT);
            }
        }, millis, TimeUnit.MILLISECONDS);
    }

    private void cancel() {
        if (timeout != null) timeout.cancel(false);
        timeout = null;
    }

    private void pump() {
        while (peer != null && pending == null && !queue.isEmpty()) {
            Request op = pending = queue.remove();
            arm(peer, op, timeoutMs);
            int status;
            try { status = peer.link.begin(op); }
            catch (RuntimeException failure) { release(FAILED); return; }
            if (status == 0) return;
            cancel();
            pending = null;
            error(op, status);
        }
    }

    private void error(Request r, int code) {
        output.accept(response(82, r.address, r.handle, null, code));
    }

    private void release(int status) {
        Peer old = peer;
        if (old == null) return;
        peer = null;
        cancel();
        if (!closed && pending != null) error(pending, status == 0 ? FAILED : status);
        pending = null;
        queue.clear();
        try { old.link.close(); } catch (RuntimeException ignored) {}
        if (!closed) {
            output.accept(connection(old.address, 0, status));
            publish();
        }
    }

    public synchronized void close() {
        closed = true;
        release(0);
    }

    private final class Peer implements Events {
        final long address;
        final Link link;
        final Set<Integer> notifications = new HashSet<>();
        List<byte[]> services;
        int mtu;

        Peer(long address, Link link) {
            this.address = address;
            this.link = link;
        }

        public void ready(int mtu, List<byte[]> services) {
            synchronized (Gatt.this) {
                if (peer != this || this.services != null) return;
                cancel();
                this.mtu = mtu;
                this.services = List.copyOf(services);
                output.accept(connection(address, mtu, 0));
            }
        }

        public void complete(int type, int handle, int status, byte[] value) {
            synchronized (Gatt.this) {
                if (peer != this || pending == null || pending.type != type || pending.handle != handle) return;
                cancel();
                Request op = pending;
                pending = null;
                if (status != 0) error(op, status);
                else if (type == READ || type == READ_DESCRIPTOR) {
                    output.accept(response(74, address, handle, value, 0));
                } else if (type == NOTIFY) {
                    if (op.flag) notifications.add(handle);
                    else notifications.remove(handle);
                    output.accept(response(84, address, handle, null, 0));
                } else if (type == WRITE_DESCRIPTOR || op.flag) {
                    output.accept(response(83, address, handle, null, 0));
                }
                pump();
            }
        }

        public void changed(int handle, byte[] value) {
            synchronized (Gatt.this) {
                if (peer == this && (notifications.contains(handle) ||
                        (pending != null && pending.type == NOTIFY && pending.flag && pending.handle == handle)))
                    output.accept(response(79, address, handle, value, 0));
            }
        }

        public void lost(int status) {
            synchronized (Gatt.this) {
                if (peer == this) release(status);
            }
        }
    }
}
