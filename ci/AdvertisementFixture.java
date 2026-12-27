package dev.bleproxy;

import java.nio.ByteBuffer;
import java.util.HexFormat;

public final class AdvertisementFixture {
    public static void main(String[] args) {
        byte[] frame = Wire.advertisement(0xc00000000001L, -59, 1, new byte[]{2, 1, 6});
        ByteBuffer input = ByteBuffer.wrap(frame);
        if (input.getShort() != 93 || input.getShort() != input.remaining()) {
            throw new AssertionError("Unexpected BLE frame type or size");
        }
        System.out.print(HexFormat.of().formatHex(frame, 4, frame.length));
    }
}
