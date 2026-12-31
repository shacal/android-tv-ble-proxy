import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const tests = realpathSync(dirname(fileURLToPath(import.meta.url)));
const installer = join(tests, '../devices/strong-srt423.mjs');
const serial = 'mock-target';
const mock = String.raw`#!/usr/bin/env node
import fs from 'node:fs';
const [flag, serial, ...args] = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync('state.json'));
const key = fs.readFileSync('sample');
if (flag !== '-s' || serial !== 'mock-target' || process.argv.join(' ').includes(key.toString())) process.exit(20);
const command = args.join(' ');
state.calls.push(command);
let result;
let exit = 0;
const uri = 'exec-out content read --user 0 --uri content://dev.bleproxy.setup/';
if (command === 'get-state') result = 'device';
else if (command === 'shell getprop ro.product.name') result = state.product ?? 'HY4600_Strong';
else if (command === 'shell getprop ro.build.version.sdk') result = state.api ?? '34';
else if (command === 'shell getprop ro.product.cpu.abi') result = state.abi ?? 'armeabi-v7a';
else if (command === 'shell getprop ro.product.cpu.abilist32') result = state.list ?? 'armeabi-v7a,armeabi';
else if (command === 'shell am get-current-user') result = state.user ?? '0';
else if (command === 'shell pm list packages --user 0')
  result = state.broken ? '' : 'package:android\npackage:dev.bleproxy.other' + (state.installed ? '\npackage:dev.bleproxy' : '');
else if (command === 'shell pm list features') result = 'feature:android.hardware.bluetooth_le';
else if (command === 'shell settings get global bluetooth_on') result = state.bluetooth ?? '1';
else if (command === 'shell getprop persist.sys.standby.mode') result = state.standby ?? '0';
else if (command === 'shell settings get global power_button_long_press') result = state.press ?? '0';
else if (args[0] === 'install') {
  if (state.reject || args[1] !== (state.installed ? '-r' : '-R') || !args[2].endsWith('/ble-proxy.apk'))
    result = 'Failure ' + key;
  else {
    state.installed = true;
    state.running = false;
    result = 'Performing Streamed Install\nSuccess\n';
  }
} else if (command === 'shell pm grant --user 0 dev.bleproxy android.permission.BLUETOOTH_SCAN') result = '';
else if (/^shell pm (grant|revoke) --user 0 dev[.]bleproxy android[.]permission[.]BLUETOOTH_CONNECT$/.test(command)) {
  if (state.running) process.exit(33);
  state.connect = command.includes(' grant ') && !state.denied;
  result = '';
} else if (command === uri + 'active' || command === uri + 'passive') {
  if (state.enabled || (command.endsWith('/active') && !state.connect)) process.exit(34);
  state.mode = command.split('/').pop();
  result = state.mode;
} else if (command === uri + 'status') {
  result = state.badStatus ? key : 'enabled=' + !!state.enabled + ' state=' +
    (state.running ? 'listening' : 'stopped') + ' subscribed=false sent=0 lastElapsedMs=0 nowElapsedMs=10' +
    (state.mode ? ' mode=' + state.mode + ' connectGranted=' + !!state.connect : '');
} else if (command === uri + 'provision') {
  if (state.paired) process.exit(30);
  result = state.malformed ? key + '\n' : key;
  if (state.failure) exit = 1;
  state.paired = state.enabled = true;
} else if (command === uri + 'enable' && state.paired) {
  state.enabled = true;
  result = 'enabled';
} else if (command === uri + 'disable' && state.paired) {
  state.running = state.enabled = false;
  result = 'disabled';
} else if (command === 'shell am start-foreground-service --user 0 -n dev.bleproxy/.Relay' && state.enabled) {
  state.running = !state.failStart;
  result = state.failStart ? 'Error: ' + key : 'Starting service: Intent';
} else process.exit(31);
fs.writeFileSync('state.json', JSON.stringify(state));
process.stderr.write(key);
process.stdout.write(result);
process.exitCode = exit;
`;

function fixture(t, state = {}) {
  const box = mkdtempSync(join(tests, '.installer-'));
  t.after(() => rmSync(box, { recursive: true, force: true }));
  const root = join(box, 'test release');
  const bin = join(box, 'bin');
  const vault = join(box, 'vault');
  const key = join(vault, 'pairing.key');
  const script = join(root, 'devices/strong-srt423.mjs');
  const sample = randomBytes(32).toString('base64');
  const stateFile = join(box, 'state.json');
  const manifest = join(root, 'SHA256SUMS');
  const hash = data => createHash('sha256').update(data).digest('hex');
  for (const dir of [dirname(script), bin, vault]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  copyFileSync(installer, script);
  writeFileSync(join(root, 'ble-proxy.apk'), 'synthetic');
  writeFileSync(manifest, hash('synthetic') + '  ble-proxy.apk\n' +
    hash(readFileSync(script)) + ' *devices/strong-srt423.mjs\n');
  writeFileSync(join(bin, 'adb'), mock, { mode: 0o700 });
  writeFileSync(join(bin, 'package.json'), '{"type":"module"}');
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(box, 'sample'), sample, { mode: 0o600 });
  writeFileSync(stateFile, JSON.stringify({ calls: [], ...state }));
  // Model an extracted archive and a separate home directory while keeping
  // all disposable fixtures inside this test workspace. Hide only outer Git markers.
  const sandbox = join(box, 'sandbox.mjs');
  writeFileSync(sandbox, `import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const exists = fs.existsSync;
    fs.existsSync = path => path.startsWith(process.cwd() + '/') && exists(path);
    syncBuiltinESMExports();`);
  const read = () => JSON.parse(readFileSync(stateFile));
  function run(action, code = 0, args = ['--serial', serial]) {
    const result = spawnSync(process.execPath, ['--import', sandbox, script, action, ...args], {
      cwd: box, env: { PATH: bin }, encoding: 'utf8', timeout: 10000,
    });
    const output = result.stdout + result.stderr;
    assert(!output.includes(sample), 'Installer disclosed key material');
    assert.equal(result.status, code, output);
    return output;
  }
  const install = (code = 0, file = key) => run('install', code, ['--serial', serial, '--key-file', file]);
  return { run, install, root, key, read, vault, manifest, sample, hash };
}

const posix = { skip: process.platform === 'win32' };
const mutations = s => s.calls.filter(x => /^(install |shell pm grant|shell am start)|\/(provision|enable|disable)$/.test(x));

test('explicit target, checksum, first provision and idempotent install', posix, t => {
  const f = fixture(t);
  f.run('check', 1, []);
  f.run('check', 1, ['--serial', 'usb']);
  f.run('check', 1, ['--serial', serial, '--serial', serial]);
  assert.equal(f.read().calls.length, 0);
  f.run('check');
  assert.deepEqual(mutations(f.read()), []);
  f.install();
  assert.equal(statSync(f.key).mode & 0o777, 0o600);
  assert(readFileSync(f.key, 'utf8') === f.sample);
  const changes = mutations(f.read());
  assert.equal(changes.length, 4);
  assert.equal(changes.filter(x => x.endsWith('/provision')).length, 1);
  f.install();
  f.run('status');
  assert.deepEqual(mutations(f.read()), changes);
});

test('missing, duplicate, corrupt and unsafe checksum entries stop before ADB', posix, t => {
  const f = fixture(t);
  const line = f.hash('synthetic') + '  ble-proxy.apk\n';
  for (const manifest of ['', line + line, line + f.hash('') + '  ../x', f.hash('bad') + '  ble-proxy.apk']) {
    writeFileSync(f.manifest, manifest);
    f.install(1);
    f.run('update', 1);
  }
  assert.equal(f.read().calls.length, 0);
  assert(!existsSync(f.key));
});

test('wrong product, SDK, ABI, user, missing package inventory or Bluetooth off', posix, t => {
  for (const values of [{ product: 'different' }, { api: '35' }, { abi: 'x86' }, { list: 'armeabi' },
    { user: '10' }, { broken: true }, { bluetooth: '0' }]) {
    const f = fixture(t, values);
    f.install(1);
    assert.deepEqual(mutations(f.read()), []);
    assert(!existsSync(f.key));
  }
});

test('refuse public directories, Git, package paths, links and overwrites', posix, t => {
  const f = fixture(t);
  f.install(1, join(f.root, 'key'));
  chmodSync(f.vault, 0o755);
  f.install(1);
  chmodSync(f.vault, 0o700);
  const link = join(f.vault, 'link');
  symlinkSync(f.key, link);
  f.install(1, link);
  writeFileSync(f.key, 'preserve');
  f.install(1);
  assert.equal(readFileSync(f.key, 'utf8'), 'preserve');
  mkdirSync(join(f.vault, '.git'));
  f.install(1, join(f.vault, 'other'));
  assert.deepEqual(mutations(f.read()), []);
});

test('enable, disable and both update paths preserve pairing', posix, t => {
  const f = fixture(t, { installed: true, paired: true, enabled: true, running: true });
  f.run('update');
  assert(f.read().running);
  f.run('disable');
  f.run('update');
  assert(!f.read().enabled && !f.read().running);
  f.run('enable');
  assert(f.read().running);
  assert(!f.read().calls.some(x => x.endsWith('/provision')));
  assert.equal(f.read().calls.filter(x => x.startsWith('install -r ')).length, 2);
});

test('untrusted ADB output and ambiguous one-shot failures are never printed or retried', posix, t => {
  for (const state of [{ malformed: true }, { failure: true }, { failStart: true }]) {
    const f = fixture(t, state);
    f.install(1);
    assert.equal(statSync(f.key).size, state.failStart ? 44 : 0);
    f.install();
    assert.equal(f.read().calls.filter(x => x.endsWith('/provision')).length, 1);
  }
  const f = fixture(t, { installed: true, badStatus: true });
  f.run('status', 1);
  f.run('update', 1);
  assert.deepEqual(mutations(f.read()), []);
});

test('install failure releases empty reservation, update never installs a missing app', posix, t => {
  const f = fixture(t, { reject: true });
  f.run('update', 1);
  assert.deepEqual(mutations(f.read()), []);
  f.install(1);
  assert(!existsSync(f.key));
  assert.equal(mutations(f.read()).length, 1);
});

test('active opt-in and passive rollback preserve prior service state and key', posix, t => {
  for (const enabled of [false, true]) {
    const f = fixture(t, { installed: true, paired: true, enabled, running: enabled, mode: 'passive' });
    f.run('active');
    assert.equal(f.read().mode, 'active');
    assert(f.read().connect);
    assert.equal(f.read().running, enabled);
    f.run('passive');
    assert.equal(f.read().mode, 'passive');
    assert(!f.read().connect);
    assert.equal(f.read().running, enabled);
    assert(!f.read().calls.some(call => call.endsWith('/provision')));
  }
});

test('reject old builds and stop safely on failed opt-in', posix, t => {
  const legacy = fixture(t, { installed: true, paired: true, enabled: true, running: true });
  legacy.run('active', 1);
  assert.deepEqual(mutations(legacy.read()), []);
  const denied = fixture(t, { installed: true, paired: true, mode: 'passive', denied: true });
  denied.run('active', 1);
  assert.equal(denied.read().mode, 'passive');
  assert(!denied.read().running);
});

test('check and status warn when the box can shut down instead of sleeping', posix, t => {
  const proxy = { installed: true, paired: true, enabled: true, running: true };
  const safe = fixture(t, proxy);
  for (const action of ['check', 'status']) {
    assert.match(safe.run(action), /Standby keeps the box on/);
    assert.doesNotMatch(safe.run(action), /Warning/);
  }
  for (const standby of ['1', '']) {
    const f = fixture(t, { ...proxy, standby });
    assert.match(f.run('status'), /Warning: standby shuts the box down/);
    assert.doesNotMatch(f.run('check'), /Standby keeps the box on/);
  }
  for (const press of ['null', '2', '3']) {
    const f = fixture(t, { ...proxy, press });
    assert.match(f.run('status'), /Warning: holding the power button/);
    assert.deepEqual(mutations(f.read()), []);
  }
});
