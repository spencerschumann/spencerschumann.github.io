// Installing, running offline, repairing and updating. The service worker needs a name other than localhost.
import { serve, launch, copyApp, sleep, check, APP } from './rig.mjs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const read = (f, dir = APP) => readFile(path.join(dir, f), 'utf8');
const sw = await read('sw.js'), version = /VERSION = 'pocket-([\d.]+)'/.exec(sw)[1];
check('sw.js and app.js have the same version', version === /VERSION = '([\d.]+)'/.exec(await read('app.js'))[1], version);
const listed = [...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
const have = [...(await readdir(APP)), ...(await readdir(path.join(APP, 'icons'))).map((f) => 'icons/' + f)].filter((f) => /\.(js|css|html|json|png)$/.test(f) && f !== 'sw.js');
const wrong = [...have.filter((f) => !listed.includes(f)), ...listed.filter((f) => !have.includes(f))];
check('the offline list has every file and no other', !wrong.length, wrong.join());

const next = await copyApp(); // the release after this one
for (const f of ['sw.js', 'app.js']) await writeFile(path.join(next, f), (await read(f, next)).replaceAll(version, '99.0.0'));

const s = await serve(await copyApp());
const url = s.url('pocket.localhost');
const b = await launch();
const HIDE = `(() => { let hidden = false; Object.defineProperty(document, 'hidden', { get: () => hidden }); window.__hide = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); }; })();`;
const open = async () => { const p = await b.page({ inject: HIDE }); await p.goto(url); return p; };
const wait = async (f) => { for (let k = 0; k < 80; k++) { if (await f().catch(() => false)) return true; await sleep(100); } return false; };
const worker = (p) => p.eval(`navigator.serviceWorker.getRegistration().then((r) => ({ waiting: r?.waiting?.state, active: r?.active?.state }))`);
const caches = (p) => p.eval('caches.keys()').then((k) => k.sort().join());
const shown = async (p) => {
  await p.eval(`document.querySelector('#gear').click()`);
  const t = await p.eval(`document.querySelector('.about').textContent`);
  await p.escape(); await sleep(100);
  return /([\d.]+) ·/.exec(t)[1];
};
try {
  let p = await open();
  check('it installs', await wait(async () => (await worker(p)).active === 'activated'));
  await p.eval(`(async () => { await (await caches.open('another-app')).put('/x', new Response('1')); localStorage['another-app'] = 'kept'; })()`);
  const m = await p.S('Page.getAppManifest'), i = await p.S('Page.getInstallabilityErrors');
  check('as an app too', !m.errors.length && !i.installabilityErrors.length, JSON.stringify([...m.errors, ...i.installabilityErrors]));

  s.down = true;
  await p.close();
  p = await open();
  check('offline it opens', (await shown(p)) === version && (await p.eval(`!!document.querySelector('.fb-prompt')`)));
  await p.goto(url + '?tab=rhythm');
  check('also by the shortcut to Rhythm', (await p.eval(`document.querySelector('nav [aria-current=page]').textContent`)) === 'Rhythm');
  s.down = false;

  const files = () => p.eval(`caches.open('pocket-${version}').then((c) => c.keys()).then((k) => k.length)`), all = await files();
  await p.eval(`caches.open('pocket-${version}').then(async (c) => { for (const k of (await c.keys()).slice(0, 7)) await c.delete(k); })`);
  await p.goto(url);
  check('a damaged copy is put right', all === listed.length + 1 && await wait(async () => (await files()) === all), all + ' files');

  s.stale = s.dir; s.dir = next; // the new worker is out, but the host still serves old copies of the rest
  await p.eval('__hide(true); __hide(false)'); // away and back
  check('a new version downloads', await wait(async () => (await worker(p)).waiting === 'installed'));
  check('and waits while the app is in use', (await shown(p)) === version);
  await p.eval('window.__same = true; __hide(true)');
  check('then takes over out of sight, all of it new', await wait(async () => !(await p.eval('window.__same')) && (await shown(p)) === '99.0.0'));
  check('it leaves its own copy and what belongs to other apps', (await caches(p)) === 'another-app,pocket-99.0.0' && (await p.eval(`localStorage['another-app']`)) === 'kept', await caches(p));
  check('no errors', !p.errors.length, p.errors.join('\n'));
} finally { s.close(); await b.close(); }
