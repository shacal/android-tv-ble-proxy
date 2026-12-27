import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { realpathSync, readFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const out = resolve('.local/out');
const native = resolve('native');
const env = { ...process.env, GOMAXPROCS: '2', CGO_ENABLED: '1',
  JAVA_TOOL_OPTIONS: '-XX:ActiveProcessorCount=2 -Xmx384m' };
const { JAVA_HOME: jdk, ANDROID_HOME: sdk } = env;
const run = (tool, args, cwd = out) => execFileSync(tool, args, { cwd, env, stdio: 'inherit' });
const query = args => execFileSync('go', args, { cwd: native, env, encoding: 'utf8' }).trim();
const build = file => run('go', ['build', '-trimpath', '-p', '2', '-mod=readonly',
  '-buildmode=c-shared', '-o', file, '.'], native);
mkdirSync(out, { recursive: true });

if (process.argv[2] === 'host') {
  env.CGO_CFLAGS = '-I' + jdk + '/include -I' + jdk + '/include/' + process.platform;
  build(join(out, 'libtransport.' + (process.platform === 'darwin' ? 'dylib' : 'so')));
} else {
  const ndk = env.ANDROID_NDK_HOME ?? join(sdk, 'ndk/28.2.13676358');
  const llvm = join(ndk, 'toolchains/llvm/prebuilt');
  const host = readdirSync(llvm).find(dir => dir.startsWith(process.platform + '-'));
  const bin = join(sdk, 'build-tools/35.0.1');
  const jar = join(sdk, 'platforms/android-35/android.jar');
  const src = resolve('app/src/dev/bleproxy');
  const lib = 'lib/armeabi-v7a/libtransport.so';
  const notices = 'assets/notices';
  const classes = join(out, 'android-classes');
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--sign-dir')) throw Error('Expected --sign-dir DIR');
  const external = args.length ? realpathSync(args[1]) : null;
  if (external && (external === process.cwd() || external.startsWith(process.cwd() + '/')))
    throw Error('Choose a signing directory outside the project');
  const apk = external ? 'ble-proxy.apk' : 'ble-proxy-test.apk';
  rmSync(join(out, apk), { force: true });
  const sign = mkdtempSync(join(out, 'sign-'));
  try {
    Object.assign(env, { GOOS: 'android', GOARCH: 'arm', GOARM: '7',
      CC: join(llvm, host, 'bin/armv7a-linux-androideabi34-clang') });
    mkdirSync(join(out, 'lib/armeabi-v7a'), { recursive: true });
    build(join(out, lib));
    rmSync(join(out, notices), { recursive: true, force: true });
    mkdirSync(join(out, notices), { recursive: true });
    for (const [name, dir] of [
      ['go', query(['env', 'GOROOT'])],
      ...['github.com/flynn/noise', 'golang.org/x/crypto', 'golang.org/x/sys']
        .map(mod => [mod.split('/').pop(), query(['list', '-m', '-f', '{{.Dir}}', mod])]),
    ]) copyFileSync(join(dir, 'LICENSE'), join(out, notices, name + '.txt'));

    rmSync(classes, { recursive: true, force: true });
    mkdirSync(classes);
    const logo = resolve('assets/logo.svg');
    copyFileSync(logo, join(out, 'assets/logo.svg'));
    const generated = join(out, 'generated');
    run(join(bin, 'aapt2'), ['compile', '--dir', resolve('app/res'), '-o', 'resources.zip']);
    run(join(bin, 'aapt2'), ['link', '-I', jar, '--manifest', resolve('app/AndroidManifest.xml'),
      '--java', generated, '-o', 'base.apk', 'resources.zip']);
    run('javac', ['--release', '17', '-cp', jar, '-d', classes, join(generated, 'dev/bleproxy/R.java'),
      ...readdirSync(src).filter(f => f.endsWith('.java')).map(f => join(src, f))]);
    run(join(bin, 'd8'), ['--min-api', '34', '--lib', jar, '--output', out,
      ...readdirSync(classes, { recursive: true }).filter(f => f.endsWith('.class')).map(f => join(classes, f))]);
    run('zip', ['-q', '-r', 'base.apk', 'classes.dex', lib, notices, 'assets/logo.svg']);
    run(join(bin, 'zipalign'), ['-f', '-P', '16', '4', 'base.apk', 'aligned.apk']);
    const store = external ? join(external, 'release.p12') : join(sign, 'temporary.p12');
    const password = external ? 'file:' + join(external, 'password.txt') : 'env:TEST_SIGN_PASS';
    env.TEST_SIGN_PASS = randomBytes(32).toString('hex');
    if (!external) run('keytool', ['-genkeypair', '-alias', 'test', '-keyalg', 'RSA', '-keystore', store,
      '-storepass:env', 'TEST_SIGN_PASS', '-dname', 'CN=Local test', '-validity', '7']);
    run(join(bin, 'apksigner'), ['sign', '--ks', store, '--ks-pass', password,
      '--out', apk, 'aligned.apk']);
    run(join(bin, 'apksigner'), ['verify', '--verbose', apk]);
    run(join(bin, 'aapt'), ['dump', 'permissions', apk]);
    const embedded = execFileSync('unzip', ['-p', apk, 'assets/logo.svg'], { cwd: out });
    if (!embedded.equals(readFileSync(logo))) throw Error('APK logo differs from the project SVG');
    const resources = execFileSync(join(bin, 'aapt2'), ['dump', 'resources', apk],
      { cwd: out, encoding: 'utf8' });
    for (const name of ['mipmap/ic_launcher', 'drawable/ic_relay', 'drawable/ic_status']) {
      if (!resources.includes(name)) throw Error('Missing icon resource ' + name);
    }
  } finally {
    rmSync(sign, { recursive: true, force: true });
  }
}
