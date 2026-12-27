package dev.bleproxy;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.UUID;

/** ESPHome API 1.14 Bluetooth messages. Only decode the request fields we implement. */
final class GattWire {
    static final int DEVICE = 68, SERVICES = 70, READ = 73, WRITE = 75,
        READ_DESCRIPTOR = 76, WRITE_DESCRIPTOR = 77, NOTIFY = 78, SLOTS = 80;
    static final int DISCONNECT = 1, CONNECT_CACHED = 4, CONNECT = 5;

    static final class Request {
        final int type;
        long address;
        int handle, addressType;
        boolean flag;
        byte[] value = new byte[0];

        Request(int type) { this.type = type; }
    }

    private static long integer(ByteBuffer in) throws IOException {
        long value = 0;
        for (int shift = 0; shift < 64 && in.hasRemaining(); shift += 7) {
            int b = in.get() & 255;
            if (shift == 63 && b > 1) throw new IOException();
            value |= (long) (b & 127) << shift;
            if (b < 128) return value;
        }
        throw new IOException();
    }

    static Request parse(int type, ByteBuffer in) throws IOException {
        Request r = new Request(type);
        int fields = 0;
        while (in.hasRemaining()) {
            long tag = integer(in);
            if (tag < 8 || tag > 34) throw new IOException();
            int field = (int) tag >>> 3;
            if ((fields & (1 << field)) != 0) throw new IOException();
            fields |= 1 << field;
            long value = integer(in);
            if (value < 0) throw new IOException();
            if ((type == WRITE && tag == 34) || (type == WRITE_DESCRIPTOR && tag == 26)) {
                if (value > 512 || value > in.remaining()) throw new IOException();
                r.value = new byte[(int) value];
                in.get(r.value);
            } else if (tag == 8 && value <= 0xffffffffffffL) {
                r.address = value;
            } else if (tag == 16 && type != SERVICES && value <= 65535) {
                r.handle = (int) value; // Request type instead of handle for DEVICE.
            } else if (tag == 24 && (type == WRITE || type == NOTIFY || type == DEVICE) && value <= 1) {
                r.flag = value == 1;
            } else if (tag == 32 && type == DEVICE && value <= 1) {
                r.addressType = (int) value;
            } else throw new IOException();
        }
        if (r.address == 0) throw new IOException();
        return r;
    }

    static byte[] slots(long address) {
        Wire msg = new Wire().number(1, address == 0 ? 1 : 0).number(2, 1);
        if (address != 0) msg.number(3, address);
        return msg.frame(81);
    }

    static byte[] connection(long address, int mtu, int error) {
        return new Wire().number(1, address).number(2, mtu > 0 ? 1 : 0)
            .number(3, mtu).number(4, error).frame(69);
    }

    static byte[] response(int id, long address, int handle, byte[] value, int error) {
        Wire message = new Wire().number(1, address);
        if (handle != 0) message.number(2, handle);
        if (value != null) message.data(3, value);
        if (error != 0) message.number(3, error);
        return message.frame(id);
    }

    static Wire attribute(UUID uuid, int handle, int shortField) {
        Wire attribute = new Wire().number(2, handle);
        long high = uuid.getMostSignificantBits(), low = uuid.getLeastSignificantBits();
        if ((int) high == 0x1000 && low == 0x800000805f9b34fbL && high >>> 32 != 0)
            return attribute.number(shortField, high >>> 32);
        return attribute.number(1, high).number(1, low);
    }
}
