import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { bundle, files } from '../ci/package.mjs';
import { checkCertificate, checkVersion } from '../ci/release.mjs';

test('first public release uses matching Android and API versions', () => {
  const manifest = readFileSync('app/AndroidManifest.xml', 'utf8');
  const wire = readFileSync('app/src/dev/bleproxy/Wire.java', 'utf8');
  assert.match(manifest, /android:versionCode="3"/);
  assert.equal(checkVersion(manifest, wire, 'v1.0.0'), '1.0.0');
});

test('manifest, DeviceInfo and canonical release tag must agree', () => {
  const manifest = 'android:versionName="1.0.0"';
  const wire = '.text(8, "android.ble-proxy").text(9, "1.0.0")';
  assert.equal(checkVersion(manifest, wire, 'v1.0.0'), '1.0.0');
  for (const tag of ['1.0.0', 'v1.0.1', 'v1.0.0-rc', 'v01.0.0']) {
    assert.throws(() => checkVersion(manifest, wire, tag));
  }
  assert.throws(() => checkVersion(manifest, wire.replace('1.0.0', '0.1.0')));
});

test('fail closed on missing, mismatched and additional signers', () => {
  const pin = 'ab'.repeat(32);
  const report = 'Signer #1 certificate SHA-256 digest: ' + pin;
  checkCertificate(report, pin.toUpperCase());
  assert.throws(() => checkCertificate('', pin));
  assert.throws(() => checkCertificate(report, 'cd'.repeat(32)));
  assert.throws(() => checkCertificate(report + '\n' + report.replace('#1', '#2'), pin));
});

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), '.release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of [...files, '.local/out/ble-proxy-test.apk', '.local/out/ble-proxy.apk', 'private.txt']) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, name.endsWith('.md') && !name.startsWith('devices/') ? readFileSync(name) : name);
  }
  return root;
}

function verify(root, expected) {
  const lines = readFileSync(join(root, 'SHA256SUMS'), 'utf8').trimEnd().split('\n');
  assert.deepEqual(lines, expected.map(name =>
    createHash('sha256').update(readFileSync(join(root, name))).digest('hex') + '  ' + name));
}

for (const rehearsal of [false, true]) {
  test(rehearsal ? 'temporary build stays separate' : 'release includes only approved files', t => {
    const root = fixture(t);
    const out = bundle(root, rehearsal);
    const apk = rehearsal ? 'ble-proxy-test.apk' : 'ble-proxy.apk';
    const zip = rehearsal ? 'ble-proxy-NON-RELEASE.zip' : 'ble-proxy.zip';
    assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS', apk, zip].sort());
    verify(out, [apk, zip]);
    const archive = join(out, zip);
    const payload = ['ble-proxy.apk', ...files];
    assert.deepEqual(execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).trim().split('\n'),
      [...payload, 'SHA256SUMS']);
    const extracted = join(root, 'extracted');
    execFileSync('unzip', ['-q', archive, '-d', extracted]);
    verify(extracted, payload);
    assert.equal(readFileSync(join(extracted, 'ble-proxy.apk'), 'utf8'), '.local/out/' + apk);
    assert.throws(() => bundle(root, rehearsal));
  });
}

test('no fallback to temporary APK or symlinked installer', t => {
  const root = fixture(t);
  const apk = join(root, '.local/out/ble-proxy.apk');
  rmSync(apk);
  assert.throws(() => bundle(root, false), /ENOENT/);
  writeFileSync(apk, 'fixture');
  const installer = join(root, 'devices/strong-srt423.mjs');
  rmSync(installer);
  symlinkSync('../private.txt', installer);
  assert.throws(() => bundle(root, false), /symlink/);
});

test('private paths and unbundled local documentation fail packaging', t => {
  const root = fixture(t);
  writeFileSync(join(root, 'devices/strong-srt423.mjs'), ['', 'Users', 'example', 'private'].join('/'));
  assert.throws(() => bundle(root, true), /Private filesystem path/);
  writeFileSync(join(root, 'devices/strong-srt423.mjs'), '// fixture');
  writeFileSync(join(root, 'README.md'), '[guide](unlisted.md)');
  assert.throws(() => bundle(root, false), /Unbundled link/);
});

test('both workflows check the same three pinned ESPHome versions', () => {
  const workflow = name => readFileSync('.github/workflows/' + name + '.yml', 'utf8');
  const pins = workflow('compatibility').match(/version: \[([^\]]+)\]/)[1].match(/\d{4}\.\d+\.\d+/g);
  assert.equal(new Set(pins).size, 3);
  assert.deepEqual([...workflow('release').matchAll(/node ci\/compatibility\.mjs (\S+)/g)]
    .map(match => match[1]), pins);
});
