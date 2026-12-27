import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';

export const files = [
  'devices/strong-srt423.mjs', 'devices/strong-srt423.md',
  'assets/logo.svg', 'DEVICES.md', 'README.md', 'LICENSE', 'SECURITY.md',
  'CONTRIBUTING.md', 'CONTRIBUTORS.md', 'MAINTAINERS.md',
  'docs/implementation.md', 'docs/compatibility.md', 'docs/releasing.md',
];

function input(root, name) {
  let path = root;
  for (const part of name.split('/')) {
    path = join(path, part);
    assert.ok(!lstatSync(path).isSymbolicLink(), 'Unexpected symlink in ' + name);
  }
  assert.ok(lstatSync(path).isFile() && lstatSync(path).size, 'Expected nonempty file ' + name);
  return path;
}

function checksum(root, name) {
  const digest = createHash('sha256').update(readFileSync(join(root, name))).digest('hex');
  return digest + '  ' + name + '\n';
}

function checkText(stage, name) {
  const markdown = readFileSync(join(stage, name), 'utf8');
  if (/(?:\/(?:Users|home|private\/var|root)\/|[A-Za-z]:[\\/]Users[\\/]|~\/\.config\/)/i.test(markdown))
    throw Error('Private filesystem path in ' + name);
  if (!name.endsWith('.md')) return;
  for (const [, target] of markdown.matchAll(/\]\(<?([^\s)>]+)/g)) {
    if (/^(https?:|mailto:|#)/i.test(target)) continue;
    const link = decodeURIComponent(target.split(/[?#]/)[0]);
    assert.ok(!posix.isAbsolute(link) && files.includes(posix.join(posix.dirname(name), link)),
      'Unbundled link in ' + name + ': ' + target);
  }
}

export function bundle(root, rehearsal) {
  const apk = rehearsal ? 'ble-proxy-test.apk' : 'ble-proxy.apk';
  const archive = rehearsal ? 'ble-proxy-NON-RELEASE.zip' : 'ble-proxy.zip';
  const output = resolve(root, '.local', rehearsal ? 'rehearsal' : 'release');
  const source = input(root, '.local/out/' + apk);
  mkdirSync(output); // Require fresh output, including for the zip central directory.
  const stage = mkdtempSync(join(root, '.local/stage-'));
  try {
    copyFileSync(source, join(stage, 'ble-proxy.apk'));
    for (const name of files) {
      mkdirSync(dirname(join(stage, name)), { recursive: true });
      copyFileSync(input(root, name), join(stage, name));
      checkText(stage, name);
    }
    const payload = ['ble-proxy.apk', ...files];
    writeFileSync(join(stage, 'SHA256SUMS'), payload.map(name => checksum(stage, name)).join(''));
    execFileSync('zip', ['-q', '-X', join(output, archive), ...payload, 'SHA256SUMS'], { cwd: stage });
    copyFileSync(source, join(output, apk));
    writeFileSync(join(output, 'SHA256SUMS'), checksum(output, apk) + checksum(output, archive));
    return output;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const mode = process.argv[2];
  assert.ok(['release', 'rehearsal'].includes(mode), 'Specify release or rehearsal');
  bundle(process.cwd(), mode === 'rehearsal');
}
