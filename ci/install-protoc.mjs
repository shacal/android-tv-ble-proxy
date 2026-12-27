// GitHub-hosted Linux x64 runner only. Keep the compiler outside the checkout.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const url = 'https://github.com/protocolbuffers/protobuf/releases/download/v33.2/protoc-33.2-linux-x86_64.zip';
const sha256 = 'b24b53f87c151bfd48b112fe4c3a6e6574e5198874f38036aff41df3456b8caf';
const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
if (!response.ok) throw new Error(`protoc download failed (HTTP ${response.status})`);
const archive = Buffer.from(await response.arrayBuffer());
if (createHash('sha256').update(archive).digest('hex') !== sha256) {
  throw new Error('protoc archive checksum mismatch');
}

const cwd = mkdtempSync(join(process.env.RUNNER_TEMP, 'protoc-'));
writeFileSync(join(cwd, 'protoc.zip'), archive);
execFileSync('unzip', ['-q', 'protoc.zip'], { cwd });
appendFileSync(process.env.GITHUB_PATH, join(cwd, 'bin') + '\n');
