package dev.bleproxy;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.function.Consumer;

final class Proxy implements AutoCloseable {
    interface Source {
        void start(Consumer<byte[]> sink);
        void stop();
        default Gatt.Factory gatt() { return null; }
        default void subscription(boolean value) {}
        default void delivered() {}
    }

    private final ServerSocket listener;
    private final Source source;
    private final byte[] key;
    private final String id, name;
    private final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(1);
    private volatile Socket current;

    Proxy(InetAddress bind, int port, byte[] key, String id, Source source) throws IOException {
        if (key.length != 32 || bind.isAnyLocalAddress()) throw new IllegalArgumentException();
        int bits = 0;
        for (byte value : key) bits |= value;
        if (bits == 0) throw new IllegalArgumentException();
        deadlines.setRemoveOnCancelPolicy(true);
        this.key = key.clone();
        this.id = id;
        this.name = "ble-" + id.replace(":", "").toLowerCase(java.util.Locale.ROOT);
        this.source = source;
        listener = new ServerSocket(port, 2, bind);
    }

    InetAddress address() { return listener.getInetAddress(); }
    int port() { return listener.getLocalPort(); }

    void serve() throws IOException {
        while (!listener.isClosed()) {
            try (Socket client = listener.accept()) {
                current = client;
                if (listener.isClosed()) return;
                client.setTcpNoDelay(true);
                client.setSoTimeout(5000);
                ScheduledFuture<?> deadline = deadlines.schedule(() -> disconnect(client), 5, TimeUnit.SECONDS);
                try { exchange(client, deadline); }
                finally { deadline.cancel(false); }
            } catch (IOException | RuntimeException ignored) {
                // A failed session never logs peer or packet contents.
                if (current == null && !listener.isClosed()) throw new IOException();
            } finally {
                current = null;
            }
        }
    }

    private static byte[] read(DataInputStream in, int max) throws IOException {
        if (in.readUnsignedByte() != 1) throw new IOException();
        int n = in.readUnsignedShort();
        if (n > max) throw new IOException();
        byte[] data = new byte[n];
        in.readFully(data);
        return data;
    }

    private static void write(DataOutputStream out, byte[] frame) throws IOException {
        out.writeByte(1);
        out.writeShort(frame.length);
        out.write(frame);
        out.flush();
    }

    private void exchange(Socket socket, ScheduledFuture<?> deadline) throws IOException {
        DataInputStream in = new DataInputStream(socket.getInputStream());
        DataOutputStream out = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
        // A client probing without a PSK needs the encryption-required marker.
        int preamble = in.readUnsignedByte();
        if (preamble == 0) {
            write(out, new byte[]{1});
            socket.shutdownOutput();
            return;
        }
        if (preamble != 1 || in.readUnsignedShort() != 0) throw new IOException();
        write(out, ("\1" + name + "\0").getBytes(StandardCharsets.US_ASCII));
        byte[] request = read(in, 49);
        if (request.length != 49 || request[0] != 0) throw new IOException();
        Noise handshake;
        try {
            handshake = new Noise(key, Arrays.copyOfRange(request, 1, 49));
        } catch (IOException rejected) {
            // aioesphomeapi distinguishes this exact Noise status from connection loss.
            write(out, ("\1Handshake MAC failure").getBytes(StandardCharsets.US_ASCII));
            socket.shutdownOutput();
            return;
        }
        try (Noise noise = handshake) {
            write(out, noise.transform(0, null));
            Session session = new Session(socket, out, noise);
            try {
                while (true) {
                    byte[] message = noise.transform(1, read(in, 4096));
                    if (!session.handle(message)) break;
                    if (session.ready) deadline.cancel(false);
                }
            } finally {
                session.close();
            }
        }
    }

    private final class Session {
        final Socket socket;
        final DataOutputStream output;
        final Noise noise;
        final ThreadPoolExecutor writer = new ThreadPoolExecutor(1, 1, 0,
            TimeUnit.SECONDS, new ArrayBlockingQueue<>(128), new ThreadPoolExecutor.AbortPolicy());
        final Gatt.Factory factory = source.gatt();
        final Gatt gatt = new Gatt(factory, this::control, deadlines, 8000);
        ScheduledFuture<?> keepalive;
        boolean ready;
        volatile boolean subscribed;

        Session(Socket socket, DataOutputStream output, Noise noise) {
            this.socket = socket;
            this.output = output;
            this.noise = noise;
        }

        synchronized void send(byte[] frame) throws IOException {
            ScheduledFuture<?> deadline = deadlines.schedule(() -> disconnect(socket), 5, TimeUnit.SECONDS);
            try { write(output, noise.transform(2, frame)); }
            finally { deadline.cancel(false); }
        }

        // Never block a platform Bluetooth callback on a socket write. A full
        // control queue closes the session instead of silently losing an ACK.
        void control(byte[] frame) {
            try {
                writer.execute(() -> {
                    try { send(frame); }
                    catch (IOException | RuntimeException e) { disconnect(socket); }
                });
            } catch (RejectedExecutionException full) { disconnect(socket); }
        }

        void forward(byte[] frame) {
            if (!subscribed || writer.getQueue().size() >= 32) return;
            long received = System.nanoTime();
            try {
                writer.execute(() -> {
                    if (!subscribed || System.nanoTime() - received > TimeUnit.SECONDS.toNanos(2)) return;
                    try { send(frame); source.delivered(); }
                    catch (IOException | RuntimeException e) { disconnect(socket); }
                });
            } catch (RejectedExecutionException ignored) {}
        }

        boolean handle(byte[] data) throws IOException {
            if (data.length < 4) throw new IOException();
            ByteBuffer b = ByteBuffer.wrap(data);
            int type = b.getShort() & 65535;
            if ((b.getShort() & 65535) != b.remaining() || (!ready && type != 1))
                throw new IOException();
            switch (type) {
                case 1:
                    if (ready) throw new IOException();
                    ready = true;
                    socket.setSoTimeout(150000);
                    send(Wire.hello(name));
                    // A client receiving a steady advertisement stream can skip
                    // its own pings. Solicit traffic before our read deadline.
                    keepalive = deadlines.scheduleWithFixedDelay(
                        () -> control(Wire.empty(7)), 60, 60, TimeUnit.SECONDS);
                    break;
                case 3: send(Wire.empty(4)); break;
                case 5: send(Wire.empty(6)); return false;
                case 7: send(Wire.empty(8)); break;
                case 9: send(Wire.info(name, id, factory != null)); break;
                case 11: send(Wire.empty(19)); break;
                case 66:
                    if (b.remaining() != 2 || b.get() != 8 || b.get() != 1) throw new IOException();
                    if (!subscribed) {
                        subscribed = true;
                        source.start(this::forward);
                        source.subscription(true);
                    }
                    break;
                case 68: case 70: case 73: case 75: case 76: case 77: case 78: case 80:
                    gatt.accept(type, b);
                    break;
                case 87: unsubscribe(); break;
                default: break;
            }
            return true;
        }

        void unsubscribe() {
            if (subscribed) {
                subscribed = false;
                source.stop();
                source.subscription(false);
            }
        }

        void close() {
            if (keepalive != null) keepalive.cancel(false);
            gatt.close();
            writer.shutdownNow();
            unsubscribe();
        }
    }

    private static void disconnect(Socket socket) {
        if (socket != null) try { socket.close(); } catch (IOException ignored) {}
    }

    public void close() {
        try { listener.close(); } catch (IOException ignored) {}
        disconnect(current);
        deadlines.shutdownNow();
        Arrays.fill(key, (byte) 0);
    }
}
