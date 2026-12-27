import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Connection } from '../.local/node_modules/@2colors/esphome-native-api/index.js';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
execFileSync(process.execPath, ['tools/fixtures.mjs']);
const child = spawn('java', ['-Djava.library.path=.local/out', '-cp', '.local/out/classes',
  'dev.bleproxy.Fixtures', 'serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
const ended = once(child, 'exit');
const key = randomBytes(32);
const timer = setTimeout(() => {
  child.kill();
  process.exit(1);
}, 20000);
try {
  child.stdin.write(key);
  const port = Number((await once(child.stdout, 'data'))[0].toString().trim());
  assert(Number.isInteger(port) && port > 0);
  const host = '127.0.0.1';
  const socket = connect({ host, port });
  const response = [];
  socket.on('data', bytes => response.push(bytes));
  socket.write(Buffer.alloc(3));
  await once(socket, 'close');
  assert.deepEqual(Buffer.concat(response), Buffer.of(1, 0, 1, 1));

  if (process.env.AIOESPHOMEAPI_LOGS) {
    // HA uses 32 ASCII zeroes for this deliberately invalid discovery probe.
    // The test key generated above never appears in command arguments.
    for (const encrypted of [false, true]) {
      const probe = spawn(process.env.AIOESPHOMEAPI_LOGS, [host, '--port', String(port),
        ...(encrypted ? ['--noise-psk', Buffer.alloc(32, 48).toString('base64')] : [])]);
      const done = once(probe, 'exit');
      let matched = false;
      const expected = encrypted ? /invalid encryption key/i : /requires encryption/i;
      let log = '';
      for (const stream of [probe.stdout, probe.stderr]) stream.on('data', chunk => {
        log += chunk.toString();
        if (expected.test(log)) {
          matched = true;
          probe.kill('SIGKILL');
        }
      });
      const limit = setTimeout(() => probe.kill('SIGKILL'), 3500);
      await done;
      clearTimeout(limit);
      assert(matched, 'Expected aioesphomeapi enrollment status');
      console.log(encrypted ? 'PASS aioesphomeapi invalid key' : 'PASS aioesphomeapi requires encryption');
    }
  }

  const partial = connect({ host, port });
  partial.write(Buffer.of(1));
  await once(partial, 'close');

  for (const valid of [false, true, true]) {
    const client = new Connection({ host, port, reconnect: false,
      encryptionKey: (valid ? key : Buffer.alloc(32, 48)).toString('base64') });
    try {
      let rejection;
      client.on('error', error => { rejection = error.message; });
      const connected = Promise.race([
        once(client, 'authorized').then(() => true),
        once(client.frameHelper, 'close').then(() => false),
      ]).catch(() => false);
      client.connect();
      assert.equal(await connected, valid);
      if (!valid) {
        assert.equal(rejection, 'Handshake failure: Handshake MAC failure');
        continue;
      }
      const info = await client.deviceInfoService();
      assert.equal(info.bluetoothProxyFeatureFlags, 33);
      assert(!info.apiEncryptionSupported);
      assert.equal(info.esphomeVersion, '2026.12.2+compat.android');
      await client.pingService();
      for (let i = 0; i < 2; i++) {
        const response = once(client, 'message.BluetoothLERawAdvertisementsResponse');
        client.subscribeBluetoothAdvertisementService();
        const [{ advertisementsList: [adv] }] = await response;
        assert.equal(adv.rssi, -73);
        assert.equal(adv.addressType, 1);
        assert.equal(adv.serviceDataList.length, 1);
        client.unsubscribeBluetoothAdvertisementService();
        await client.pingService();
      }
    } finally {
      client.disconnect();
    }
  }
  console.log('PASS partial handshake timeout, plaintext and wrong-key rejection, Noise, discovery, ping, raw BLE, resubscribe and reconnect');
} finally {
  key.fill(0);
  child.stdin.end();
  const [code] = await ended;
  clearTimeout(timer);
  assert.equal(code, 0);
}
