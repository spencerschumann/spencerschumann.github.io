// Every test, one after another: node tests/all.mjs
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const failed = [];
for (const name of ['logic', 'fingerboard', 'rhythm', 'ear', 'offline', 'random']) {
  console.log('\n' + name);
  const file = fileURLToPath(new URL(name + '.mjs', import.meta.url));
  if (spawnSync(process.execPath, ['--no-warnings', file], { stdio: 'inherit' }).status !== 0) failed.push(name);
}
console.log(failed.length ? '\nFAILED: ' + failed.join(', ') : '\nAll passed');
process.exitCode = failed.length ? 1 : 0;
