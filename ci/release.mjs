import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function checkVersion(manifest, wire, tag) {
  const version = manifest.match(/android:versionName="([^"]+)"/)?.[1];
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  assert.equal(wire.match(/\.text\(8,\s*"android\.ble-proxy"\)\s*\.text\(9,\s*"([^"]+)"\)/)?.[1],
    version, 'Wire.java must advertise the manifest version');
  if (tag !== undefined) assert.equal(tag, 'v' + version, 'Release tag must match the manifest');
  return version;
}

export function checkCertificate(report, pin) {
  assert.match(pin, /^[a-f0-9]{64}$/i);
  const digests = [...report.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)$/gim)];
  assert.deepEqual(digests.map(match => match[1].toLowerCase()), [pin.toLowerCase()],
    'Expected only the pinned release signer');
}

function checkSources() {
  const tag = process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF_TYPE === 'tag';
  return checkVersion(readFileSync('app/AndroidManifest.xml', 'utf8'),
    readFileSync('app/src/dev/bleproxy/Wire.java', 'utf8'), tag ? process.env.GITHUB_REF_NAME ?? '' : undefined);
}

function sign() {
  const version = checkSources();
  const env = process.env;
  assert.equal(env.GITHUB_EVENT_NAME, 'push');
  assert.equal(env.GITHUB_REF, 'refs/tags/v' + version);
  assert.equal(env.GITHUB_REF_PROTECTED, 'true');
  const store = env.RELEASE_KEYSTORE_BASE64;
  const password = env.RELEASE_PASSWORD;
  delete env.RELEASE_KEYSTORE_BASE64;
  delete env.RELEASE_PASSWORD;
  assert.ok(store && password && !/[\r\n]/.test(password), 'Missing or invalid signing credentials');
  assert.match(env.RELEASE_CERT_SHA256, /^[a-f0-9]{64}$/i);
  const dir = mkdtempSync(join(env.RUNNER_TEMP, 'sign-'));
  try {
    writeFileSync(join(dir, 'release.p12'), Buffer.from(store, 'base64'), { mode: 0o600 });
    writeFileSync(join(dir, 'password.txt'), password + '\n', { mode: 0o600 });
    execFileSync(process.execPath, ['tools/build.mjs', '--sign-dir', dir], { stdio: 'inherit' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const signer = join(env.ANDROID_HOME, 'build-tools/35.0.1/apksigner');
  checkCertificate(execFileSync(signer, ['verify', '--print-certs', '.local/out/ble-proxy.apk'],
    { encoding: 'utf8' }), env.RELEASE_CERT_SHA256);
}

if (import.meta.main) {
  assert.ok(['check', 'sign'].includes(process.argv[2]));
  if (process.argv[2] === 'sign') sign();
  else console.log('App version ' + checkSources());
}
