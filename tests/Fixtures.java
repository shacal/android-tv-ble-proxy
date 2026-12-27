package dev.bleproxy;

import java.net.InetAddress;
import java.util.Base64;
import java.util.Arrays;
import java.util.function.Consumer;

public final class Fixtures {
    private static final String ID = "02:00:00:00:00:01";
    private static final String NAME = "ble-020000000001";

    static void validateAccess() {
        for (int uid : new int[]{0, 1000, 10000, 102000, 2000}) {
            try {
                Activation.requireShell(uid, uid == 2000 ? "w" : "r");
                throw new AssertionError();
            } catch (SecurityException expected) {}
        }
        Activation.requireShell(2000, "r");
        Activation gate = new Activation();
        if (gate.consume(0)) throw new AssertionError();
        gate.arm(1);
        if (!gate.consume(120000) || gate.consume(120000)) throw new AssertionError();
        gate.arm(1);
        if (gate.consume(120001)) throw new AssertionError();
        gate.arm(1);
        gate.disarm();
        if (gate.consume(2)) throw new AssertionError();
    }

    static void validateRecords() {
        byte[] record = {2, 1, 6, 5, 22, (byte) 149, (byte) 254, 0, 1};
        if (!Arrays.equals(record, Records.miBeacon(Arrays.copyOf(record, 128)))) throw new AssertionError();
        for (int i = 0; i < record.length; i++) {
            if (Records.miBeacon(Arrays.copyOf(record, i)) != null) throw new AssertionError();
        }
        record[5] = 0;
        if (Records.miBeacon(record) != null) throw new AssertionError();
        for (int size : new int[]{0, 63}) {
            try {
                Wire.advertisement(1, -70, 0, new byte[size]);
                throw new AssertionError();
            } catch (IllegalArgumentException expected) {}
        }
    }

    static byte[] sample() {
        return Wire.advertisement(0xfedcba987654L, -73, 1,
            new byte[]{2, 1, 6, 5, 22, (byte) 149, (byte) 254, 0, 1});
    }

    private static void emit(byte[] frame) {
        System.out.println(Base64.getEncoder().encodeToString(frame));
    }

    public static void main(String[] args) throws Exception {
        validateAccess();
        validateRecords();
        if (args.length == 0) {
            emit(Wire.hello(NAME));
            emit(Wire.info(NAME, ID));
            for (int type : new int[]{4, 6, 8, 19, 81}) emit(Wire.empty(type));
            emit(sample());
            return;
        }
        if (args[0].equals("gatt")) {
            FakePeripheral.emit(Fixtures::emit);
            return;
        }
        if (args[0].equals("validate")) {
            FakePeripheral.validate();
            return;
        }
        byte[] key = System.in.readNBytes(32);
        Proxy.Source source = new Proxy.Source() {
            boolean scanning;
            public Gatt.Factory gatt() {
                if (!args[0].equals("active")) return null;
                return (address, type) -> scanning && address == FakePeripheral.ADDRESS && type == 1
                    ? new FakePeripheral() : null;
            }
            public void start(Consumer<byte[]> sink) {
                if (scanning) throw new AssertionError();
                scanning = true;
                sink.accept(sample());
            }
            public void stop() { scanning = false; }
        };
        try (Proxy proxy = new Proxy(InetAddress.getByName("127.0.0.1"), 0, key, ID, source)) {
            System.out.println(proxy.port());
            Thread stop = new Thread(() -> {
                try { System.in.read(); } catch (Exception ignored) {}
                proxy.close();
            });
            stop.setDaemon(true);
            stop.start();
            proxy.serve();
        }
    }
}
