package dev.bleproxy;

import android.bluetooth.*;
import android.content.*;
import android.os.*;
import java.util.*;
import static dev.bleproxy.GattWire.*;

/** A direct LE connection to one recently scanned peripheral. No bonding API. */
final class AndroidGatt extends BluetoothGattCallback implements Gatt.Link {
    private static final UUID HID = UUID.fromString("00001812-0000-1000-8000-00805f9b34fb");
    private static final UUID CCC = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private final Context context;
    private final BluetoothDevice device;
    private final HandlerThread callbacks = new HandlerThread("ble-link");
    private final Map<Integer, BluetoothGattCharacteristic> characteristics = new HashMap<>();
    private final Map<Integer, BluetoothGattDescriptor> descriptors = new HashMap<>();
    private final Map<BluetoothGattDescriptor, Integer> handles = new IdentityHashMap<>();
    private volatile BluetoothGatt client;
    private volatile Request current;
    private Gatt.Events events;
    private int mtu = 23;
    private boolean watchingBond;
    private final BroadcastReceiver bondChange = new BroadcastReceiver() {
        public void onReceive(Context app, Intent intent) {
            BluetoothDevice changed = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class);
            if (device.equals(changed) && intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE,
                    BluetoothDevice.BOND_NONE) != BluetoothDevice.BOND_NONE) events.lost(Gatt.DENIED);
        }
    };

    AndroidGatt(Context context, BluetoothDevice device) {
        this.context = context;
        this.device = device;
    }

    static boolean safe(BluetoothDevice device) {
        if (device.getBondState() != BluetoothDevice.BOND_NONE) return false;
        BluetoothClass kind = device.getBluetoothClass();
        return kind == null || kind.getMajorDeviceClass() != BluetoothClass.Device.Major.PERIPHERAL;
    }

    public void open(Gatt.Events events) {
        this.events = events;
        if (!safe(device)) throw new SecurityException();
        callbacks.start();
        context.registerReceiver(bondChange, new IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED),
            null, new Handler(callbacks.getLooper()), Context.RECEIVER_EXPORTED);
        watchingBond = true;
        client = device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE,
            BluetoothDevice.PHY_LE_1M_MASK, new Handler(callbacks.getLooper()));
        if (client == null) throw new IllegalStateException();
    }

    private boolean valid(BluetoothGatt gatt) {
        if (client != gatt) return false;
        try {
            if (Receiver.canConnect(context) && safe(device)) return true;
        } catch (RuntimeException ignored) {}
        events.lost(Gatt.DENIED);
        return false;
    }

    @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int state) {
        if (!valid(gatt)) return;
        if (status != 0 || state == BluetoothProfile.STATE_DISCONNECTED) {
            events.lost(status == 0 ? 19 : status);
        } else if (state == BluetoothProfile.STATE_CONNECTED) {
            try {
                if (!gatt.requestMtu(517)) discover(gatt);
            } catch (RuntimeException failure) { events.lost(Gatt.FAILED); }
        }
    }

    private boolean discovering;
    private void discover(BluetoothGatt gatt) {
        if (discovering) return;
        discovering = true;
        try {
            if (!gatt.discoverServices()) events.lost(Gatt.FAILED);
        } catch (RuntimeException failure) { events.lost(Gatt.FAILED); }
    }

    @Override public void onMtuChanged(BluetoothGatt gatt, int negotiated, int status) {
        if (!valid(gatt) || discovering) return;
        if (status == 0 && negotiated >= 23 && negotiated <= 517) mtu = negotiated;
        discover(gatt);
    }

    @Override public void onServiceChanged(BluetoothGatt gatt) {
        if (client == gatt) events.lost(Gatt.FAILED);
    }

    private static int unique(Set<Integer> used, int handle) {
        if (handle <= 0 || handle > 65535 || !used.add(handle)) throw new IllegalArgumentException();
        return handle;
    }

    @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
        if (!valid(gatt)) return;
        if (status != 0) { events.lost(status); return; }
        try {
            List<byte[]> services = new ArrayList<>();
            Set<Integer> used = new HashSet<>();
            for (BluetoothGattService service : gatt.getServices()) {
                if (HID.equals(service.getUuid())) { events.lost(Gatt.DENIED); return; }
                Wire s = attribute(service.getUuid(), unique(used, service.getInstanceId()), 4);
                for (BluetoothGattCharacteristic c : service.getCharacteristics()) {
                    int handle = unique(used, c.getInstanceId());
                    characteristics.put(handle, c);
                    Wire ch = attribute(c.getUuid(), handle, 5).number(3, c.getProperties());
                    // Android exposes no public descriptor instance ID. Use
                    // consecutive handles in discovery order and reject collisions.
                    for (BluetoothGattDescriptor d : c.getDescriptors()) {
                        unique(used, ++handle);
                        descriptors.put(handle, d);
                        handles.put(d, handle);
                        ch.data(4, attribute(d.getUuid(), handle, 3).encode());
                    }
                    s.data(3, ch.encode());
                }
                byte[] encoded = s.encode();
                if (encoded.length > 60000 || services.size() >= 96) throw new IllegalArgumentException();
                services.add(encoded);
            }
            if (services.isEmpty()) events.lost(Gatt.FAILED);
            else events.ready(mtu, services);
        } catch (RuntimeException failure) { events.lost(Gatt.FAILED); }
    }

    // Android may not expose remote permissions. Reject explicitly protected
    // attributes before submitting any operation to the platform stack.
    private static boolean protectedAccess(int permissions, boolean write) {
        int mask = write ? BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED
            | BluetoothGattCharacteristic.PERMISSION_WRITE_ENCRYPTED_MITM
            | BluetoothGattCharacteristic.PERMISSION_WRITE_SIGNED
            | BluetoothGattCharacteristic.PERMISSION_WRITE_SIGNED_MITM
            : BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED
            | BluetoothGattCharacteristic.PERMISSION_READ_ENCRYPTED_MITM;
        return (permissions & mask) != 0;
    }

    public int begin(Request op) {
        BluetoothGatt gatt = client;
        if (gatt == null || !safe(device) || !Receiver.canConnect(context)) throw new SecurityException();
        current = op;
        BluetoothGattCharacteristic c = characteristics.get(op.handle);
        BluetoothGattDescriptor d = descriptors.get(op.handle);
        if (op.type == READ_DESCRIPTOR || op.type == WRITE_DESCRIPTOR) {
            if (d == null) return Gatt.INVALID;
            if (protectedAccess(d.getPermissions(), op.type == WRITE_DESCRIPTOR)) return Gatt.DENIED;
            if (op.type == READ_DESCRIPTOR) return gatt.readDescriptor(d) ? 0 : Gatt.FAILED;
            if (CCC.equals(d.getUuid())) return Gatt.DENIED;
            return gatt.writeDescriptor(d, op.value) == BluetoothStatusCodes.SUCCESS ? 0 : Gatt.FAILED;
        }
        if (c == null) return Gatt.INVALID;
        if (op.type != NOTIFY && protectedAccess(c.getPermissions(), op.type == WRITE)) return Gatt.DENIED;
        int props = c.getProperties();
        switch (op.type) {
            case READ:
                if ((props & BluetoothGattCharacteristic.PROPERTY_READ) == 0) return 2;
                return gatt.readCharacteristic(c) ? 0 : Gatt.FAILED;
            case WRITE:
                int property = op.flag ? BluetoothGattCharacteristic.PROPERTY_WRITE
                    : BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE;
                if ((props & property) == 0) return 3;
                if (!op.flag && op.value.length > mtu - 3) return 13;
                int mode = op.flag ? BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                    : BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;
                return gatt.writeCharacteristic(c, op.value, mode) == BluetoothStatusCodes.SUCCESS ? 0 : Gatt.FAILED;
            case NOTIFY:
                BluetoothGattDescriptor ccc = c.getDescriptor(CCC);
                boolean notify = (props & BluetoothGattCharacteristic.PROPERTY_NOTIFY) != 0;
                if (ccc == null || (!notify && (props & BluetoothGattCharacteristic.PROPERTY_INDICATE) == 0))
                    return Gatt.UNSUPPORTED;
                if (protectedAccess(ccc.getPermissions(), true)) return Gatt.DENIED;
                byte[] value = !op.flag ? BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
                    : notify ? BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    : BluetoothGattDescriptor.ENABLE_INDICATION_VALUE;
                if (!gatt.setCharacteristicNotification(c, op.flag)) return Gatt.FAILED;
                if (gatt.writeDescriptor(ccc, value) == BluetoothStatusCodes.SUCCESS) return 0;
                gatt.setCharacteristicNotification(c, !op.flag);
                return Gatt.FAILED;
            default: return Gatt.UNSUPPORTED;
        }
    }

    @Override public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic c,
            byte[] data, int status) {
        if (valid(gatt)) events.complete(READ, c.getInstanceId(), status, data);
    }

    @Override public void onCharacteristicWrite(BluetoothGatt gatt, BluetoothGattCharacteristic c, int status) {
        if (valid(gatt)) events.complete(WRITE, c.getInstanceId(), status, null);
    }

    @Override public void onDescriptorRead(BluetoothGatt gatt, BluetoothGattDescriptor d,
            int status, byte[] data) {
        if (valid(gatt)) events.complete(READ_DESCRIPTOR, handles.getOrDefault(d, -1), status, data);
    }

    @Override public void onDescriptorWrite(BluetoothGatt gatt, BluetoothGattDescriptor d, int status) {
        if (!valid(gatt)) return;
        Request op = current;
        if (op != null && op.type == NOTIFY && CCC.equals(d.getUuid())) {
            BluetoothGattCharacteristic c = d.getCharacteristic();
            if (status != 0) {
                try { gatt.setCharacteristicNotification(c, !op.flag); }
                catch (RuntimeException failure) { events.lost(Gatt.FAILED); return; }
            }
            events.complete(NOTIFY, c.getInstanceId(), status, null);
        } else {
            events.complete(WRITE_DESCRIPTOR, handles.getOrDefault(d, -1), status, null);
        }
    }

    @Override public void onCharacteristicChanged(BluetoothGatt gatt, BluetoothGattCharacteristic c, byte[] data) {
        if (valid(gatt)) events.changed(c.getInstanceId(), data);
    }

    public void close() {
        BluetoothGatt gatt = client;
        client = null;
        current = null;
        if (gatt != null) {
            try { gatt.disconnect(); } catch (RuntimeException ignored) {}
            try { gatt.close(); } catch (RuntimeException ignored) {}
        }
        if (watchingBond) {
            try { context.unregisterReceiver(bondChange); } catch (RuntimeException ignored) {}
        }
        if (callbacks.isAlive()) callbacks.quit();
    }
}
