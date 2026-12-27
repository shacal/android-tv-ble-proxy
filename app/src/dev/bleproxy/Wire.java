package dev.bleproxy;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

final class Wire {
    private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();

    private void varint(long value) {
        while ((value & ~127L) != 0) {
            bytes.write((int) value | 128);
            value >>>= 7;
        }
        bytes.write((int) value);
    }

    Wire number(int field, long value) {
        varint(field << 3);
        varint(value);
        return this;
    }

    Wire data(int field, byte[] value) {
        varint((field << 3) | 2);
        varint(value.length);
        bytes.write(value, 0, value.length);
        return this;
    }

    private Wire text(int field, String value) {
        return data(field, value.getBytes(StandardCharsets.UTF_8));
    }

    byte[] encode() { return bytes.toByteArray(); }

    byte[] frame(int type) {
        return ByteBuffer.allocate(4 + bytes.size()).putShort((short) type)
            .putShort((short) bytes.size()).put(bytes.toByteArray()).array();
    }

    static byte[] empty(int type) {
        return new Wire().frame(type);
    }

    static byte[] hello(String name) {
        return new Wire().number(1, 1).number(2, 14).text(3, "Android BLE Proxy")
            .text(4, name).frame(2);
    }

    static byte[] info(String name, String id) {
        return info(name, id, false);
    }

    static byte[] info(String name, String id, boolean active) {
        return new Wire().text(2, name).text(3, id).text(4, "2026.12.2+compat.android")
            .text(6, "Android TV").text(8, "android.ble-proxy").text(9, "1.0.0")
            .text(12, "Android BLE Proxy").number(15, active ? 39 : 33).text(18, id).frame(10);
    }

    static byte[] advertisement(long address, int rssi, int type, byte[] record) {
        if (address < 0 || address > 0xffffffffffffL || rssi < -127 || rssi > 20
                || type < 0 || type > 1 || record.length == 0 || record.length > 62)
            throw new IllegalArgumentException();
        Wire entry = new Wire().number(1, address).number(2, (rssi << 1) ^ (rssi >> 31))
            .number(3, type).data(4, record);
        return new Wire().data(1, entry.bytes.toByteArray()).frame(93);
    }
}
