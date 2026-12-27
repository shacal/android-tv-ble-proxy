import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import protobuf from '../.local/node_modules/protobufjs/index.js';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
assert.equal(JSON.parse(readFileSync('.local/node_modules/protobufjs/package.json')).version, '8.8.1');
const pins = {
  '2026.12.2': ['563d33660614cef507161d1417db61672b93b6e461e65f1a8d978f6b27557ede',
    'f33fc87a39bdf7066f750d0ed38b25c6c62ca288f1689523985bf915b2c94c3d'],
  '2026.11.3': ['bde88dc48fe65c366ab7013e712e694aaee6855bc3a6ffae063e182acd5a0b92',
    '7a2e0a76abc5f8da60e170b2f217f6b91cc3ddfae18b7c3cd60ab198c99e43e5'],
  '2026.10.2': ['52d1831f8621c436dd15d8d19b6eaf6a632fe13e4bb00966f8b31dba39680917',
    '1206b5d2bf815a2ad68c180a4dd5a0b42579e6b3f4fa55d389d80699d95ed20f'],
};
const types = new Map([
  [2, 'HelloResponse'], [4, 'AuthenticationResponse'], [6, 'DisconnectResponse'],
  [8, 'PingResponse'], [10, 'DeviceInfoResponse'], [19, 'ListEntitiesDoneResponse'],
  [81, 'BluetoothConnectionsFreeResponse'], [93, 'BluetoothLERawAdvertisementsResponse'],
]);
const frames = execFileSync(process.execPath, ['tools/fixtures.mjs'], { encoding: 'utf8' })
  .trim().split('\n').map(line => Buffer.from(line, 'base64'));

const gattTypes = new Map([
  [69, 'BluetoothDeviceConnectionResponse'], [71, 'BluetoothGATTGetServicesResponse'],
  [72, 'BluetoothGATTGetServicesDoneResponse'], [74, 'BluetoothGATTReadResponse'],
  [79, 'BluetoothGATTNotifyDataResponse'], [81, 'BluetoothConnectionsFreeResponse'],
  [82, 'BluetoothGATTErrorResponse'], [83, 'BluetoothGATTWriteResponse'],
  [84, 'BluetoothGATTNotifyResponse'], [85, 'BluetoothDevicePairingResponse'],
  [86, 'BluetoothDeviceUnpairingResponse'], [88, 'BluetoothDeviceClearCacheResponse'],
]);
const activeFrames = execFileSync('java', ['-cp', '.local/out/classes', 'dev.bleproxy.Fixtures', 'gatt'],
  { encoding: 'utf8' }).trim().split('\n').map(line => Buffer.from(line, 'base64'));

function checkGatt(root) {
  const pending = new Map(gattTypes);
  for (const frame of activeFrames) {
    const id = frame.readUInt16BE();
    assert.equal(frame.readUInt16BE(2), frame.length - 4);
    assert(pending.has(id));
    const type = root.lookupType(pending.get(id));
    pending.delete(id);
    assert.equal(type.options['(id)'], id);
    const msg = type.decode(frame.subarray(4));
    assert.equal(type.verify(msg), null);
    if (id === 81) {
      assert.deepEqual([msg.free, msg.limit], [0, 1]);
      assert.deepEqual(msg.allocated.map(Number), [0xfedcba987654]);
      continue;
    }
    assert.equal(Number(msg.address), 0xfedcba987654);
    if (id === 69) assert(msg.connected && msg.mtu === 64 && msg.error === 0);
    if (id === 71) {
      const [service] = msg.services;
      assert.equal(service.short_uuid, 0x180f);
      const [c] = service.characteristics;
      assert.deepEqual([c.short_uuid, c.properties, c.handle], [0x2a19, 30, 3]);
      assert.deepEqual(c.descriptors.map(d => d.short_uuid), [0x2902, 0x2901]);
    }
    if ([74, 79, 83, 84].includes(id)) assert.equal(msg.handle, 3);
    if (id === 74 || id === 79) assert.deepEqual([...msg.data], [id === 74 ? 42 : 7]);
    if (id === 82) assert.deepEqual([msg.handle, msg.error], [99, 1]);
    if ([85, 86, 88].includes(id)) assert(msg.error && !msg.paired && !msg.success);
  }
  assert.equal(pending.size, 0);
}

async function schema(version, options) {
  const file = '.local/' + version + (options ? '.opts' : '.proto');
  const url = 'https://raw.githubusercontent.com/esphome/esphome/' + version
    + '/esphome/components/api/' + (options ? 'api_options.proto' : 'api.proto');
  let bytes;
  if (existsSync(file)) bytes = readFileSync(file);
  else {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    assert(response.ok);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pins[version][Number(options)]);
  if (!existsSync(file)) writeFileSync(file, bytes);
  return bytes.toString();
}

for (const version of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(pins)) {
  assert(Object.hasOwn(pins, version));
  const root = new protobuf.Root();
  for (const options of [true, false]) {
    protobuf.parse(await schema(version, options), root, { keepCase: true });
  }
  const pending = new Map(types);
  for (const frame of frames) {
    const id = frame.readUInt16BE();
    assert.equal(frame.readUInt16BE(2), frame.length - 4);
    assert(pending.has(id));
    const type = root.lookupType(pending.get(id));
    pending.delete(id);
    assert.equal(type.options['(id)'], id);
    const msg = type.decode(frame.subarray(4));
    assert.equal(type.verify(msg), null);
    if (id === 2) assert.deepEqual([msg.api_version_major, msg.api_version_minor], [1, 14]);
    else if (id === 10) {
      assert.equal(msg.bluetooth_proxy_feature_flags, 33);
      assert.equal(msg.esphome_version, '2026.12.2+compat.android');
      assert(!msg.api_encryption_supported && !msg.api_encryption_provisionable);
      assert.equal(msg.bluetooth_mac_address, msg.mac_address);
      assert.equal(msg.name, 'ble-020000000001');
    } else if (id === 93) {
      assert.equal(msg.advertisements.length, 1);
      const [adv] = msg.advertisements;
      assert.equal(Number(adv.address), 0xfedcba987654);
      assert.equal(adv.address_type, 1);
      assert.equal(adv.rssi, -73);
      assert.equal(Buffer.from(adv.data).toString('hex'), '020106051695fe0001');
    } else assert.equal(frame.length, 4);
  }
  assert.equal(pending.size, 0);
  checkGatt(root);
  console.log(version, 'PASS', types.size, 'base frames and', gattTypes.size, 'GATT frames');
}
