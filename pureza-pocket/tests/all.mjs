// Every test, all at once, each in a Chrome of its own: node tests/all.mjs
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const run = (title) => new Promise((done) => {
  const t = performance.now(), out = [], [name, ...args] = title.split(' ');
  const c = spawn(process.execPath, ['--no-warnings', fileURLToPath(new URL(name + '.mjs', import.meta.url)), ...args]);
  for (const s of [c.stdout, c.stderr]) s.on('data', (d) => out.push(d));
  c.on('close', (code) => {
    console.log(`\n${title}, ${Math.round((performance.now() - t) / 1000)} s\n${Buffer.concat(out).toString().trimEnd()}`);
    done(code === 0 ? null : title);
  });
});
const failed = (await Promise.all(['logic', 'offline', 'fingerboard', 'ear', 'rhythm read', 'rhythm others', 'random phone', 'random small'].map(run))).filter(Boolean);
console.log(failed.length ? '\nFAILED: ' + failed.join(', ') : '\nAll passed');
process.exitCode = failed.length ? 1 : 0;
