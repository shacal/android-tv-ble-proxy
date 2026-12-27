import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Connection } from '../.local/node_modules/@2colors/esphome-native-api/index.js';
import { pb } from '../.local/node_modules/@2colors/esphome-native-api/lib/utils/messages.js';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
execFileSync(process.execPath, ['tools/fixtures.mjs']);
const jvm = ['-Djava.library.path=.local/out', '-cp', '.local/out/classes', 'dev.bleproxy.Fixtures'];
execFileSync('java', [...jvm, 'validate'], { timeout: 5000 });
console.log('PASS parser, HID exclusion, ordering, operation and connection timeouts, stale callbacks, close');

const address = 0xfedcba987654;
async function exercise(active) {
  const host = spawn('java', [...jvm, active ? 'active' : 'serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const ended = once(host, 'exit');
  const key = randomBytes(32);
  const timeout = setTimeout(() => { host.kill(); process.exit(1); }, 15000);
  try {
    host.stdin.write(key);
    const port = Number((await once(host.stdout, 'data'))[0].toString().trim());
    assert(Number.isInteger(port) && port > 0);
    for (const cached of active ? [false, true] : [false]) {
      const client = new Connection({ host: '127.0.0.1', port, reconnect: false, encryptionKey: key.toString('base64') });
      const next = async name => (await once(client, 'message.' + name))[0];
      try {
        const ready = once(client, 'authorized');
        client.connect();
        await ready;
        const info = await client.deviceInfoService();
        assert.equal(info.projectVersion, '1.0.0');
        assert.equal(info.bluetoothProxyFeatureFlags, active ? 39 : 33);
        const initial = await client.sendMessageAwaitResponse(new pb.SubscribeBluetoothConnectionsFreeRequest(),
          'BluetoothConnectionsFreeResponse');
        assert.equal(initial.free, Number(active));
        assert.equal(initial.limit, Number(active));
        const ad = next('BluetoothLERawAdvertisementsResponse');
        client.subscribeBluetoothAdvertisementService();
        await ad;
        if (!active) {
          const denied = await client.connectBluetoothDeviceService(address, 1);
          assert(!denied.connected && denied.error);
          continue;
        }
        assert(!(await client.connectBluetoothDeviceService(address + 1, 1)).connected);
        const allocation = next('BluetoothConnectionsFreeResponse');
        const connected = await client.connectBluetoothDeviceService(address, 1, cached);
        assert(connected.connected && connected.mtu === 64);
        const slots = await allocation;
        assert.equal(slots.free, 0);
        assert.deepEqual(slots.allocatedList, [address]);
        assert(!(await client.connectBluetoothDeviceService(address + 1, 1)).connected);
        const { servicesList: [service] } = await client.listBluetoothGATTServicesService(address);
        assert.equal(service.uuid, '0000180f-0000-1000-8000-00805f9b34fb');
        const [characteristic] = service.characteristicsList;
        assert.equal(characteristic.handle, 3);
        assert.equal(characteristic.descriptorsList.length, 2);
        const read = async () => Buffer.from((await client.readBluetoothGATTCharacteristicService(address, 3)).data, 'base64');
        assert.deepEqual(await read(), Buffer.of(42));
        await client.writeBluetoothGATTCharacteristicService(address, 3, Buffer.of(10), true);
        assert.deepEqual(await read(), Buffer.of(10));
        client.sendMessage(new pb.BluetoothGATTWriteRequest([address, 3, false, Buffer.of(77)]));
        assert.deepEqual(await read(), Buffer.of(77));
        await client.writeBluetoothGATTDescriptorService(address, 5, Buffer.of(11));
        const descriptor = await client.readBluetoothGATTDescriptorService(address, 5);
        assert.deepEqual(Buffer.from(descriptor.data, 'base64'), Buffer.of(11));
        const notification = next('BluetoothGATTNotifyDataResponse');
        await client.notifyBluetoothGATTCharacteristicService(address, 3);
        assert.deepEqual(Buffer.from((await notification).data, 'base64'), Buffer.of(77));
        let unexpected = false;
        client.on('message.BluetoothGATTNotifyDataResponse', () => { unexpected = true; });
        await client.sendMessageAwaitResponse(new pb.BluetoothGATTNotifyRequest([address, 3, false]),
          'BluetoothGATTNotifyResponse');
        const error = await client.sendMessageAwaitResponse(new pb.BluetoothGATTReadRequest([address, 99]),
          'BluetoothGATTErrorResponse');
        assert.equal(error.handle, 99);
        assert.equal(error.error, 1);
        assert(!unexpected);
        if (cached) {
          const free = next('BluetoothConnectionsFreeResponse');
          assert(!(await client.disconnectBluetoothDeviceService(address)).connected);
          assert.equal((await free).free, 1);
        }
      } finally { client.disconnect(); }
    }
  } finally {
    host.stdin.end();
    key.fill(0);
    const [exit] = await ended;
    clearTimeout(timeout);
    assert.equal(exit, 0);
  }
}
await exercise(false);
await exercise(true);
console.log('PASS encrypted passive denial, V3 links, slot subscription, services, reads, writes, descriptors, notifications and teardown');
