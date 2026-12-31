#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync,
  openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const apk = join(root, 'ble-proxy.apk');
const pkg = 'dev.bleproxy';
const usage = `Node 26+ on macOS or Linux. Run from the extracted release.
node devices/strong-srt423.mjs check|status|update|disable|enable|active|passive --serial SERIAL
node devices/strong-srt423.mjs install --serial SERIAL --key-file /private/directory/key
The first install requires a new file under an existing owner-only directory.
See devices/strong-srt423.md for setup and recovery.`;

class Problem extends Error {}
function requireThat(ok, message) {
  if (!ok) throw new Problem(message);
}

function parse(args) {
  const [action, ...options] = args;
  requireThat(['check', 'install', 'status', 'update', 'disable', 'enable', 'active', 'passive'].includes(action), usage);
  const values = new Map();
  for (let i = 0; i < options.length; i += 2) {
    const name = options[i];
    const value = options[i + 1];
    requireThat(['--serial', '--key-file'].includes(name) && !values.has(name) &&
      value && !value.startsWith('-'), usage);
    values.set(name, value);
  }
  const serial = values.get('--serial');
  requireThat(serial && /^[A-Za-z0-9_\[][-A-Za-z0-9_.:\[\]%]{0,254}$/.test(serial)
    && !['usb', 'local', 'any'].includes(serial.toLowerCase()), 'Supply one explicit ADB serial with --serial.');
  const keyFile = values.get('--key-file');
  requireThat(!keyFile || action === 'install', usage);
  return { action, serial, keyFile };
}

function verifyBundle() {
  const manifest = join(root, 'SHA256SUMS');
  const fail = 'Release verification failed. Extract the complete trusted package again.';
  try {
    requireThat(lstatSync(manifest).isFile(), fail);
    const seen = new Set();
    for (const line of readFileSync(manifest, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      const match = /^([a-fA-F0-9]{64}) [ *](?:\.\/)?([A-Za-z0-9._/-]+)$/.exec(line);
      requireThat(match, fail);
      const [, expected, name] = match;
      requireThat(!seen.has(name) && !name.split('/').some(s => !s || s === '.' || s === '..'), fail);
      const file = join(root, name);
      requireThat(realpathSync(file) === file && lstatSync(file).isFile(), fail);
      const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
      requireThat(hash === expected.toLowerCase(), fail);
      seen.add(name);
    }
    requireThat(seen.has('ble-proxy.apk') && lstatSync(apk).size > 0, fail);
  } catch {
    throw new Problem(fail);
  }
  console.log('Release checksums verified.');
}

function reserveKey(file) {
  const fail = 'Use a new absolute key path outside the release and Git, in your own private directory (mode 700).';
  requireThat(file && isAbsolute(file) && resolve(file) === file, fail);
  const parent = dirname(file);
  const uid = process.getuid();
  let fd;
  try {
    requireThat(realpathSync(parent) === parent && relative(root, file).startsWith('..' + sep), fail);
    for (let dir = parent; ; dir = dirname(dir)) {
      requireThat(!existsSync(join(dir, '.git')), fail);
      const info = lstatSync(dir);
      requireThat(info.isDirectory() && [0, uid].includes(info.uid), fail);
      if (dir === parent) requireThat(info.uid === uid && (info.mode & 0o777) === 0o700, fail);
      else requireThat(!(info.mode & 0o022) || (info.mode & 0o1000), fail);
      if (dir === dirname(dir)) break;
    }
    fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    const info = fstatSync(fd);
    requireThat(info.isFile() && info.uid === uid && info.nlink === 1 && (info.mode & 0o777) === 0o600, fail);
    fsyncSync(fd);
    const directory = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY);
    try { fsyncSync(directory); } finally { closeSync(directory); }
    return fd;
  } catch {
    if (fd !== undefined) closeSync(fd);
    throw new Problem(fail);
  }
}

function device(serial) {
  function run(args, label, timeout = 15000) {
    // Capture both streams, including spawn errors. Never stringify a child result.
    const result = spawnSync('adb', ['-s', serial, ...args], {
      timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const ok = !result.error && result.status === 0 && result.stdout;
    result.stderr?.fill(0);
    if (!ok) result.stdout?.fill(0);
    requireThat(ok, label + ' failed. Check Platform-Tools, the serial, connection and ADB authorization.');
    return result.stdout;
  }

  const shell = (...args) => run(['shell', ...args], 'ADB command').toString().trim();
  const provider = verb => run(['exec-out', 'content', 'read', '--user', '0',
    '--uri', 'content://dev.bleproxy.setup/' + verb], 'Proxy ' + verb);

  function inspect() {
    requireThat(run(['get-state'], 'ADB connection').toString().trim() === 'device', 'ADB target is not ready.');
    const prop = key => shell('getprop', key);
    requireThat(prop('ro.product.name') === 'HY4600_Strong', 'Product mismatch. Expected HY4600_Strong.');
    requireThat(prop('ro.build.version.sdk') === '34', 'Android version mismatch. Expected API 34.');
    requireThat(prop('ro.product.cpu.abi') === 'armeabi-v7a' &&
      prop('ro.product.cpu.abilist32').split(',').includes('armeabi-v7a'), 'CPU mismatch. Expected ARMv7.');
    requireThat(shell('am', 'get-current-user') === '0', 'The primary Android user must be active.');
    const packages = shell('pm', 'list', 'packages', '--user', '0').split(/\r?\n/);
    requireThat(packages.includes('package:android') && packages.every(p => p.startsWith('package:')),
      'Cannot determine whether the proxy is installed.');
    const installed = packages.includes('package:' + pkg);
    console.log('Strong SRT423 target matched. Proxy ' + (installed ? 'installed.' : 'absent.'));
    return installed;
  }

  function bluetooth() {
    requireThat(shell('pm', 'list', 'features').split(/\r?\n/).includes('feature:android.hardware.bluetooth_le'),
      'BLE support was not detected.');
    requireThat(shell('settings', 'get', 'global', 'bluetooth_on') === '1', 'Bluetooth must be on.');
  }

  // The firmware can shut down instead of sleeping, and shuts down when its property is
  // missing. Neither an app nor ADB may write that property, so only report it.
  function sleep() {
    const standby = shell('getprop', 'persist.sys.standby.mode');
    const press = shell('settings', 'get', 'global', 'power_button_long_press');
    if (standby !== '0') console.log('Warning: standby shuts the box down, which stops the proxy. '
      + 'In the energy saver settings on the box, set the standby mode to sleep.');
    if (!['0', '1', '4', '5'].includes(press)) console.log('Warning: holding the power button offers to shut '
      + 'the box down. To make it sleep instead, run: adb -s ' + serial
      + ' shell settings put global power_button_long_press 0');
    if (standby === '0') console.log('Standby keeps the box on.');
  }

  function status() {
    const value = provider('status').toString();
    const pattern = /^enabled=(true|false) state=(stopped|listening|(?:retry_)?(?:waiting_network|checking_pairing|binding|listening)) subscribed=(true|false) sent=(\d{1,20}) lastElapsedMs=(\d{1,20}) nowElapsedMs=(\d{1,20})(?: mode=(active|passive) connectGranted=(true|false))?$/;
    const match = pattern.exec(value);
    requireThat(match, 'Cannot read proxy status. Check the installed version and ADB permissions.');
    return { enabled: match[1] === 'true', state: match[2], text: match[0], mode: match[7], connect: match[8] === 'true' };
  }

  function change(enabled) {
    const verb = enabled ? 'enable' : 'disable';
    requireThat(provider(verb).toString() === verb + 'd',
      'Could not change the proxy state. Check pairing and the installed version.');
  }

  function grant() {
    requireThat(shell('pm', 'grant', '--user', '0', pkg, 'android.permission.BLUETOOTH_SCAN') === '',
      'Could not grant Bluetooth scanning.');
  }

  async function finish(enabled, start = false) {
    if (start) {
      const result = shell('am', 'start-foreground-service', '--user', '0', '-n', pkg + '/.Relay');
      requireThat(/^Starting service:/.test(result) && !/error|exception|denied/i.test(result),
        'Service start failed. Keep the key and run enable after checking permissions.');
    }
    let current;
    for (let attempt = 0; attempt < 6; attempt++) {
      if (attempt) await wait(500);
      current = status();
      if (current.enabled === enabled && current.state === (enabled ? 'listening' : 'stopped')) break;
    }
    console.log(current.text);
    requireThat(current.enabled === enabled && current.state === (enabled ? 'listening' : 'stopped'),
      'Requested state not confirmed. Keep the key. Check network and status before retrying.');
  }

  async function setMode(mode, previous) {
    requireThat(previous.mode, 'Upgrade to 0.2.0 or later before switching modes.');
    const active = mode === 'active';
    if (previous.mode === mode && previous.connect === active) return console.log(previous.text);
    if (active) bluetooth();
    if (previous.enabled) {
      change(false);
      await finish(false);
    }
    const permission = grant => requireThat(
      shell('pm', grant ? 'grant' : 'revoke', '--user', '0', pkg, 'android.permission.BLUETOOTH_CONNECT') === '',
      'Could not change the Bluetooth connection permission. Check status before continuing.');
    if (active && !previous.connect) permission(true);
    requireThat(provider(mode).toString() === mode, 'Mode change rejected. Check status before enabling.');
    if (!active && previous.connect) permission(false);
    const now = status();
    requireThat(now.mode === mode && now.connect === active, 'Mode or permission mismatch. Check status.');
    if (previous.enabled) {
      grant();
      change(true);
    }
    await finish(previous.enabled, previous.enabled);
  }

  function install(replace) {
    const result = run(['install', replace ? '-r' : '-R', apk], 'APK installation', 120000).toString();
    requireThat(/^Success\s*$/m.test(result) && !/Failure|Error:/i.test(result),
      'APK installation rejected. Check release signature and Android compatibility. Do not clear data.');
  }

  async function firstInstall(file) {
    const fd = reserveKey(file);
    let attempted = false;
    try {
      install(false);
      grant();
      attempted = true;
      const raw = provider('provision');
      try {
        const key = Buffer.from(raw.toString('latin1'), 'base64');
        try {
          requireThat(raw.length === 44 && key.length === 32 && key.some(byte => byte !== 0) &&
            raw.equals(Buffer.from(key.toString('base64'))), 'Invalid provisioning response.');
          writeFileSync(fd, raw);
          fsyncSync(fd);
        } finally { key.fill(0); }
      } finally { raw.fill(0); }
    } catch (error) {
      if (attempted) throw new Problem('Provisioning or private storage failed. The key may already be issued. Keep the file and app data. Do not provision again.');
      throw error;
    } finally {
      closeSync(fd);
      if (!attempted) unlinkSync(file);
    }
    console.log('One-time key saved in the requested private file. Keep it safe.');
    await finish(true, true);
  }

  return { inspect, bluetooth, sleep, status, change, grant, finish, install, firstInstall, setMode };
}

async function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return console.log(usage);
  requireThat(Number(process.versions.node.split('.')[0]) >= 26, 'Node.js 26 or newer is required.');
  requireThat(['darwin', 'linux'].includes(process.platform), 'Use macOS or Linux. Windows file ACLs are unsupported.');
  const { action, serial, keyFile } = parse(args);
  if (['check', 'install', 'update'].includes(action)) verifyBundle();
  const adb = device(serial);
  const installed = adb.inspect();
  if (action === 'check') {
    adb.bluetooth();
    adb.sleep();
    if (installed) console.log(adb.status().text);
    return;
  }
  if (action === 'install') {
    if (installed) {
      console.log('Already installed. Pairing unchanged. Use update or enable as needed.');
      console.log(adb.status().text);
      return;
    }
    adb.bluetooth();
    return adb.firstInstall(keyFile);
  }
  requireThat(installed, 'Proxy is absent. Use install first.');
  const previous = adb.status();
  if (action === 'status') {
    console.log(previous.text);
    return adb.sleep();
  }
  if (action === 'active' || action === 'passive') return adb.setMode(action, previous);
  if (action === 'disable') {
    adb.change(false);
    return adb.finish(false);
  }
  if (action === 'update') {
    adb.install(true);
    if (!previous.enabled) return adb.finish(false);
  } else adb.bluetooth();
  adb.grant();
  adb.change(true);
  await adb.finish(true, true);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Problem ? error.message : 'Installer stopped. Preserve the private key and app data.');
  process.exitCode = 1;
}
