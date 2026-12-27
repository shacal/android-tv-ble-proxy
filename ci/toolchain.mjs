import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
if (process.argv[2] === 'java') {
  const home = env.JAVA_HOME_21_X64;
  appendFileSync(env.GITHUB_PATH, join(home, 'bin') + '\n');
  appendFileSync(env.GITHUB_ENV, 'JAVA_HOME=' + home + '\n');
} else if (process.argv[2] === 'android') {
  const ndk = '28.2.13676358';
  execFileSync(join(env.ANDROID_HOME, 'cmdline-tools/latest/bin/sdkmanager'),
    ['platforms;android-35', 'build-tools;35.0.1', 'ndk;' + ndk], { stdio: 'inherit' });
  appendFileSync(env.GITHUB_ENV, 'ANDROID_NDK_HOME=' + join(env.ANDROID_HOME, 'ndk', ndk) + '\n');
} else {
  throw Error('Expected java or android');
}
