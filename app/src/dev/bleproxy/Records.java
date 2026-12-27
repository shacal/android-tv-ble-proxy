package dev.bleproxy;

import java.util.Arrays;

final class Records {
    static byte[] miBeacon(byte[] bytes) { return legacy(bytes, false); }

    // Reject malformed AD structures and omit OS padding. Active mode also
    // excludes advertised HID services, HID appearance and remote controls.
    static byte[] legacy(byte[] bytes, boolean active) {
        int position = 0;
        boolean found = false;
        while (position < bytes.length) {
            int length = bytes[position] & 255;
            if (length == 0) break;
            int end = position + 1 + length;
            if (end > bytes.length || end > 62) return null;
            int type = bytes[position + 1] & 255;
            if (active && (type == 2 || type == 3 || type == 0x16)) {
                for (int i = position + 2; i + 1 < end; i += 2) {
                    if (bytes[i] == 0x12 && bytes[i + 1] == 0x18) return null;
                    if (type == 0x16) break;
                }
            }
            if (active && type == 0x19 && length == 3) {
                int category = ((bytes[position + 2] & 255) | ((bytes[position + 3] & 255) << 8)) >>> 6;
                if (category == 6 || category == 15) return null;
            }
            if (length >= 4 && bytes[position + 1] == 0x16
                    && (bytes[position + 2] & 255) == 0x95
                    && (bytes[position + 3] & 255) == 0xfe) found = true;
            position = end;
        }
        return (found || (active && position > 0)) ? Arrays.copyOf(bytes, position) : null;
    }
}
