package dev.bleproxy;

import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.Context;
import android.os.*;
import java.util.*;
import java.util.function.Consumer;

class Receiver implements Proxy.Source {
    private static final ParcelUuid MI = ParcelUuid.fromString("0000fe95-0000-1000-8000-00805f9b34fb");
    private final Context context;
    private final boolean allowGatt;
    private final Map<Long, Seen> nearby = new LinkedHashMap<>();
    private static final class Seen {
        final BluetoothDevice device;
        final long time = SystemClock.elapsedRealtime();
        final int type;
        Seen(BluetoothDevice device, int type) { this.device = device; this.type = type; }
    }

    private final BluetoothManager manager;
    private final Runnable fail;
    private BluetoothLeScanner scanner;
    private volatile ScanCallback active;

    Receiver(Context context, Runnable fail) {
        this.context = context;
        allowGatt = Pairing.active(context) && canConnect(context);
        manager = context.getSystemService(BluetoothManager.class);
        this.fail = fail;
    }

    static boolean canConnect(Context context) {
        return context.checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT)
            == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    public Gatt.Factory gatt() {
        if (!allowGatt) return null;
        return (address, type) -> {
            Seen seen;
            synchronized (nearby) { seen = nearby.get(address); }
            if (seen == null || seen.type != type || SystemClock.elapsedRealtime() - seen.time > 90000
                    || !canConnect(context) || !Pairing.active(context)
                    || !AndroidGatt.safe(seen.device)
                    || manager.getConnectionState(seen.device, BluetoothProfile.GATT) != BluetoothProfile.STATE_DISCONNECTED)
                return null;
            return new AndroidGatt(context, seen.device);
        };
    }

    public void start(Consumer<byte[]> sink) {
        try {
            scanner = manager.getAdapter().getBluetoothLeScanner();
            ScanFilter filter = new ScanFilter.Builder().setServiceData(MI, new byte[0]).build();
            List<ScanFilter> filters = new ArrayList<>();
            filters.add(filter);
            if (allowGatt) {
                // Keep explicit filters for screen-off scanning. Include flags,
                // UUID lists, manufacturer data and 16/32/128-bit service data.
                for (int type : new int[]{1, 2, 3, 4, 5, 6, 7, 0xff, 0x16, 0x20, 0x21})
                    filters.add(new ScanFilter.Builder()
                        .setAdvertisingDataTypeWithData(type, new byte[0], new byte[0]).build());
            }
            ScanSettings settings = new ScanSettings.Builder().setLegacy(true)
                .setScanMode(ScanSettings.SCAN_MODE_BALANCED).setReportDelay(0).build();
            active = new ScanCallback() {
                public void onScanFailed(int code) {
                    if (this == active) fail.run();
                }

                public void onScanResult(int event, ScanResult result) {
                    if (this != active || result.getScanRecord() == null) return;
                    long age = SystemClock.elapsedRealtimeNanos() - result.getTimestampNanos();
                    if (age < 0 || age > 5_000_000_000L) return;
                    byte[] data = Records.legacy(result.getScanRecord().getBytes(), allowGatt);
                    if (data == null) return;
                    try {
                        long address = Long.parseLong(result.getDevice().getAddress().replace(":", ""), 16);
                        int type = Build.VERSION.SDK_INT >= 35 && result.getDevice().getAddressType() == 1 ? 1 : 0;
                        if (allowGatt) {
                            if (!AndroidGatt.safe(result.getDevice())) return;
                            if (result.isConnectable()) synchronized (nearby) {
                                if (active != this) return;
                                nearby.remove(address);
                                if (nearby.size() >= 128) nearby.remove(nearby.keySet().iterator().next());
                                nearby.put(address, new Seen(result.getDevice(), type));
                            }
                        }
                        sink.accept(Wire.advertisement(address, result.getRssi(), type, data));
                    } catch (IllegalArgumentException ignored) {
                        // Invalid platform record.
                    } catch (SecurityException denied) {
                        fail.run();
                    }
                }
            };
            scanner.startScan(filters, settings, active);
        } catch (RuntimeException unavailable) {
            active = null;
            fail.run();
            throw unavailable;
        }
    }

    public void stop() {
        ScanCallback previous = active;
        active = null;
        synchronized (nearby) { nearby.clear(); }
        if (previous != null) {
            try { scanner.stopScan(previous); }
            catch (RuntimeException unavailable) { fail.run(); }
        }
    }
}
