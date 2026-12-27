import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const classes = '.local/out/classes';
mkdirSync(classes, { recursive: true });
execFileSync('javac', ['--release', '17', '-d', classes,
  ...['Wire', 'Noise', 'Proxy', 'Records', 'Activation', 'Gatt', 'GattWire'].map(name => 'app/src/dev/bleproxy/' + name + '.java'),
  'tests/Fixtures.java', 'tests/FakePeripheral.java'], { stdio: 'inherit' });
execFileSync('java', ['-cp', classes, 'dev.bleproxy.Fixtures'], { stdio: 'inherit' });
