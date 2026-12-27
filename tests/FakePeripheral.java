package dev.bleproxy;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.*;
import java.util.concurrent.*;
import static dev.bleproxy.GattWire.*;

/** Synthetic link used by the JVM server and deterministic state tests. */
final class FakePeripheral implements Gatt.Link {
    static final long ADDRESS = 0xfedcba987654L;
    static final String BASE = "-0000-1000-8000-00805f9b34fb";
    private Gatt.Events events;
    private byte[] value = {42};
    private byte[] description = {9};
    private boolean closed;
    private int starts;
    private boolean delay;
    private boolean stallOpen;

    static byte[] service() {
        Wire ccc = attribute(UUID.fromString("00002902" + BASE), 4, 3);
        Wire label = attribute(UUID.fromString("00002901" + BASE), 5, 3);
        Wire characteristic = attribute(UUID.fromString("00002a19" + BASE), 3, 5)
            .number(3, 30).data(4, ccc.encode()).data(4, label.encode());
        return attribute(UUID.fromString("0000180f" + BASE), 1, 4)
            .data(3, characteristic.encode()).encode();
    }

    public void open(Gatt.Events target) {
        events = target;
        if (!stallOpen) events.ready(64, List.of(service()));
    }

    public int begin(Request op) {
        starts++;
        if (closed) throw new AssertionError();
        if (delay) return 0;
        if (op.handle != (op.type == READ_DESCRIPTOR || op.type == WRITE_DESCRIPTOR ? 5 : 3))
            return Gatt.INVALID;
        if (op.type == WRITE) value = op.value;
        if (op.type == WRITE_DESCRIPTOR) description = op.value;
        events.complete(op.type, op.handle, 0, op.type == READ_DESCRIPTOR ? description : value);
        if (op.type == NOTIFY) events.changed(op.handle, value);
        return 0;
    }

    public void close() {
        if (closed) throw new AssertionError();
        closed = true;
    }

    private static ByteBuffer command(int handle) {
        return ByteBuffer.wrap(new Wire().number(1, ADDRESS).number(2, handle).encode());
    }

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static void expect(BlockingQueue<byte[]> results, int... ids) throws Exception {
        for (int id : ids) {
            byte[] frame = results.poll(2, TimeUnit.SECONDS);
            check(frame != null && ByteBuffer.wrap(frame).getShort() == id);
        }
    }

    static void emit(java.util.function.Consumer<byte[]> sink) throws Exception {
        ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
        try (Gatt session = new Gatt((a, t) -> new FakePeripheral(), sink, clock, 1000)) {
            session.accept(DEVICE, command(CONNECT));
            session.accept(SLOTS, ByteBuffer.allocate(0));
            session.accept(SERVICES, ByteBuffer.wrap(new Wire().number(1, ADDRESS).encode()));
            session.accept(READ, command(3));
            session.accept(WRITE, ByteBuffer.wrap(new Wire().number(1, ADDRESS).number(2, 3)
                .number(3, 1).data(4, new byte[]{7}).encode()));
            session.accept(NOTIFY, ByteBuffer.wrap(new Wire().number(1, ADDRESS).number(2, 3)
                .number(3, 1).encode()));
            session.accept(READ, command(99));
            for (int type : new int[]{2, 3, 6}) session.accept(DEVICE, command(type));
        } finally { clock.shutdownNow(); }
    }

    static void validate() throws Exception {
        for (byte[] bytes : List.of(new byte[]{8, -128}, new byte[]{8, 1, 8, 2},
                new byte[]{8, 1, 34, 3, 1}, new byte[]{8, 1, 34, -127, 4}, new byte[]{8, 0})) {
            try {
                parse(WRITE, ByteBuffer.wrap(bytes));
                throw new AssertionError();
            } catch (IOException expected) {}
        }
        check(Records.legacy(new byte[]{3, 3, 0x12, 0x18}, true) == null);
        check(Records.legacy(new byte[]{3, 0x19, (byte) 0xc0, 3}, true) == null);
        check(Records.legacy(new byte[]{3, 3, 15, 24}, true) != null);
        check(Records.legacy(new byte[]{3, 3, 15, 24}, false) == null);
        if (!Arrays.equals(attribute(UUID.fromString("fedcba98-7654-3210-8000-000000000001"), 1, 3).encode(),
                new Wire().number(2, 1).number(1, 0xfedcba9876543210L).number(1, 0x8000000000000001L).encode()))
            throw new AssertionError();
        BlockingQueue<byte[]> frames = new LinkedBlockingQueue<>();
        ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor();
        FakePeripheral first = new FakePeripheral(), second = new FakePeripheral(), third = new FakePeripheral();
        first.delay = true;
        second.stallOpen = true;
        Queue<FakePeripheral> links = new ArrayDeque<>(List.of(first, second, third));
        try (Gatt session = new Gatt((address, type) -> links.remove(), frames::add, clock, 100)) {
            session.accept(SLOTS, ByteBuffer.allocate(0));
            session.accept(DEVICE, command(CONNECT));
            expect(frames, 81, 81, 69);
            session.accept(READ, command(3));
            session.accept(READ_DESCRIPTOR, command(5));
            check(first.starts == 1);
            first.events.complete(READ, 3, 2, null);
            check(first.starts == 2);
            expect(frames, 82, 82, 69, 81);
            check(first.closed);
            session.accept(DEVICE, command(CONNECT_CACHED));
            first.events.lost(19);
            expect(frames, 81, 69, 81);
            check(second.closed);
            session.accept(DEVICE, command(CONNECT_CACHED));
            expect(frames, 81, 69);
            second.events.ready(23, List.of());
            session.accept(DEVICE, command(2));
            session.accept(DEVICE, command(3));
            session.accept(DEVICE, command(6));
            expect(frames, 85, 86, 88);
            check(frames.isEmpty() && !third.closed);
        } finally { clock.shutdownNow(); }
        check(third.closed);
        third.events.changed(3, new byte[]{1});
        check(frames.isEmpty());
    }
}
