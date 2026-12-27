package dev.bleproxy;

import java.io.IOException;

final class Noise implements AutoCloseable {
    static { System.loadLibrary("transport"); }
    private static native long open(byte[] key, byte[] hello);
    private static native byte[] process(long handle, int operation, byte[] input);
    private static native void release(long handle);
    private long handle;

    Noise(byte[] key, byte[] hello) throws IOException {
        handle = open(key, hello);
        if (handle == 0) throw new IOException();
    }

    synchronized byte[] transform(int operation, byte[] input) throws IOException {
        if (handle == 0) throw new IOException();
        byte[] result = process(handle, operation, input);
        if (result == null) throw new IOException();
        return result;
    }

    public synchronized void close() {
        if (handle != 0) release(handle);
        handle = 0;
    }
}
