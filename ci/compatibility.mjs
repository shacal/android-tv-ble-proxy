import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const subscribe = 'SubscribeBluetoothLEAdvertisementsRequest';
const response = 'BluetoothLERawAdvertisementsResponse';
const advertisement = 'BluetoothLERawAdvertisement';

export const fixtures = [
  { name: subscribe, hex: '0801', text: 'flags: 1' },
  {
    name: response,
    hex: '0a110881808080808030107518012203020106',
    text: String.raw`advertisements {
  address: 211106232532993
  rssi: -59
  address_type: 1
  data: "\002\001\006"
}`,
  },
];

// Protobuf wire bytes alone cannot distinguish uint32 from uint64.
export function checkSchema(source) {
  const proto = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
  function message(name, declarations) {
    const body = proto.match(new RegExp('message\\s+' + name + '\\s*\\{([^}]*)\\}'))?.[1];
    assert.ok(body, 'Missing message ' + name);
    const fields = body.replace(/\[[^\]]*\]/g, '').split(';')
      .map(line => line.trim().replace(/\s+/g, ' ').replace(/\s*=\s*/, '='));
    for (const declaration of declarations) {
      assert.ok(fields.includes(declaration), name + ' expected ' + declaration);
    }
  }
  message(subscribe, ['option (id)=66', 'uint32 flags=1']);
  message(response, ['option (id)=93', 'repeated ' + advertisement + ' advertisements=1']);
  message(advertisement, ['uint64 address=1', 'sint32 rssi=2', 'uint32 address_type=3', 'bytes data=4']);
}

export async function get(url, request = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await pause(1000 * attempt);
    let result;
    try {
      const raw = url.match(/^https:\/\/raw\.githubusercontent\.com\/esphome\/esphome\/([0-9.]+)\/(.+)$/);
      const alternate = attempt > 0 && raw;
      const endpoint = alternate
        ? 'https://api.github.com/repos/esphome/esphome/contents/' + raw[2] + '?ref=' + raw[1]
        : url;
      result = await request(endpoint, {
        signal: AbortSignal.timeout(15000),
        headers: alternate ? { Accept: 'application/vnd.github.raw+json' } : {},
      });
    } catch (error) {
      if (attempt === 2) throw error;
      continue;
    }
    if (result.ok) return result;
    await result.body?.cancel();
    if (attempt === 2 || (result.status !== 429 && result.status < 500)) {
      throw new Error(url + ' returned HTTP ' + result.status);
    }
  }
}

export function stableTag({ tag_name, draft, prerelease }) {
  assert.ok(draft === false && prerelease === false, 'Expected a published stable release');
  assert.match(tag_name, /^\d{4}\.\d{1,2}\.\d+$/);
  return tag_name;
}

async function run(target) {
  const version = target === 'latest'
    ? stableTag(await (await get('https://api.github.com/repos/esphome/esphome/releases/latest')).json())
    : target;
  assert.match(version, /^\d{4}\.\d{1,2}\.\d+$/, 'Provide a release tag or latest');
  console.log('Checking ESPHome ' + version);
  const base = 'https://raw.githubusercontent.com/esphome/esphome/' + version + '/esphome/components/api/';
  const cwd = mkdtempSync(join(process.cwd(), '.esphome-'));
  try {
    for (const file of ['api.proto', 'api_options.proto']) {
      const source = await (await get(base + file)).text();
      if (file === 'api.proto') checkSchema(source);
      writeFileSync(join(cwd, file), source);
    }
    execFileSync('javac', ['--release', '17', '-d', cwd, 'app/src/dev/bleproxy/Wire.java', 'ci/AdvertisementFixture.java']);
    const actual = execFileSync('java', ['-cp', cwd, 'dev.bleproxy.AdvertisementFixture'], { encoding: 'utf8' });
    for (const { name, hex, text } of fixtures) {
      if (name === response) assert.equal(actual, hex, 'App BLE encoder differs from fixture');
      const encode = execFileSync('protoc', ['--encode=' + name, 'api.proto'], { cwd, input: text });
      assert.equal(encode.toString('hex'), hex, name + ' encoding changed');
      const decode = execFileSync('protoc', ['--decode=' + name, 'api.proto'], {
        cwd, input: Buffer.from(hex, 'hex'), encoding: 'utf8',
      });
      assert.equal(decode.trim(), text, name + ' decoding changed');
    }
    console.log('Passed both protobuf fixtures for ' + version);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  run(process.argv[2]).catch(error => {
    console.error(error);
    console.error('Check network and compiler errors first. For schema or wire changes, review support manually. Keep all existing pins.');
    process.exitCode = 1;
  });
}
