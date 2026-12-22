// Test rig: serves the app as GitHub Pages does, and drives it in a separate headless Chrome with real touches.
// Environment: CHROME, if Chrome isn't in its usual place; SHOTS, a folder to keep pictures in.
import http from 'node:http';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

export const APP = fileURLToPath(new URL('..', import.meta.url));
const CHROME = process.env.CHROME || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find((f) => existsSync(f));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let fails = 0;
export function check(name, ok, detail = '') {
  if (!ok) { fails++; process.exitCode = 1; }
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (detail === '' ? '' : '  (' + detail + ')'));
}
export const failed = () => fails;

const temps = [];
/** A copy of the app in a temporary folder; `extra` is added to the end of files, to let a test look inside. */
export async function copyApp(extra = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-app-'));
  temps.push(dir);
  await cp(APP, dir, { recursive: true, filter: (f) => path.basename(f) !== 'tests' });
  for (const [f, code] of Object.entries(extra)) await appendFile(path.join(dir, f), '\n' + code + '\n');
  return dir;
}

/**
 * Serves a folder at /pureza-pocket/ with GitHub Pages' ten minutes of caching. Can be set on the fly: `dir`, `down`, and
 * `stale`, the folder that plain names still give after a release, as the host's own cache may.
 */
export async function serve(dir = APP) {
  const s = { dir, stale: null, down: false };
  const server = http.createServer(async (req, res) => {
    if (s.down) { req.socket.destroy(); return; }
    const { pathname, search } = new URL(req.url, 'http://x');
    const rel = pathname.startsWith('/pureza-pocket/') ? pathname.slice(15) || 'index.html' : null;
    try {
      const body = await readFile(path.join(s.stale && !search && rel !== 'sw.js' ? s.stale : s.dir, rel));
      res.writeHead(200, { 'content-type': TYPES[path.extname(rel)] || 'application/octet-stream', 'cache-control': 'max-age=600', vary: 'Accept-Encoding' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  s.url = (host = '127.0.0.1') => `http://${host}:${server.address().port}/pureza-pocket/`;
  s.close = () => { server.closeAllConnections(); server.close(); };
  return s;
}

export const PHONE = { width: 412, height: 839 };

/** A Chrome of its own, with an empty profile and no sound. */
export async function launch() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pocket-chrome-'));
  temps.push(dir);
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run',
    '--no-default-browser-check', '--mute-audio', '--disable-extensions', '--disable-sync', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100);
  await sleep(150);
  const [port, wsPath] = readFileSync(portFile, 'utf8').split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map(), listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (!d.id) { listeners.forEach((f) => f(d)); return; }
    const p = pending.get(d.id);
    pending.delete(d.id);
    if (d.error) p.j(new Error(p.method + ': ' + d.error.message)); else p.r(d.result);
  };
  const send = (method, params = {}, sessionId = undefined) => new Promise((r, j) => {
    pending.set(++id, { r, j, method });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    page: (options) => page({ send, on: (f) => listeners.push(f) }, options),
    close: async () => {
      await send('Browser.close').catch(() => {});
      ws.close();
      for (let i = 0; i < 30 && proc.exitCode == null; i++) await sleep(100);
      if (proc.exitCode == null) proc.kill();
      for (const t of temps) await rm(t, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    },
  };
}

async function page(browser, { size = PHONE, dark = false, inject = '' } = {}) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const S = (method, params) => browser.send(method, params, sessionId);
  const p = { S, errors: [] };
  browser.on((d) => {
    if (d.sessionId !== sessionId) return;
    if (d.method === 'Runtime.exceptionThrown') p.errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.method === 'Page.javascriptDialogOpening') S('Page.handleJavaScriptDialog', { accept: true });
  });
  for (const domain of ['Page', 'Runtime', 'Network']) await S(domain + '.enable');
  await S('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 2, mobile: true });
  await S('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  await S('Page.addScriptToEvaluateOnNewDocument', { source: SPY + inject });

  const settle = async (go) => {
    await p.eval('window.__leaving = true'); // to tell the page being left from the one to come
    await go();
    for (let i = 0; i < 200; i++) {
      if (await p.eval(`!window.__leaving && document.readyState === 'complete'`).catch(() => false)) return sleep(250);
      await sleep(50);
    }
    throw new Error('The page did not load');
  };
  p.goto = (url) => settle(() => S('Page.navigate', { url }));
  p.reload = () => settle(() => S('Page.reload', { ignoreCache: true }));
  p.close = () => browser.send('Target.closeTarget', { targetId });
  p.eval = async (expression) => {
    const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  /** Change what the app has stored, and load it afresh. */
  p.setup = async (patch) => {
    await p.eval(`(() => {
      const put = (a, b) => { for (const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? put(a[k] || {}, b[k]) : b[k]; return a; };
      localStorage['pureza-pocket'] = JSON.stringify(put(JSON.parse(localStorage['pureza-pocket'] || '{}'), ${JSON.stringify(patch)}));
    })()`);
    await p.reload();
  };
  p.shot = async (name) => {
    if (!process.env.SHOTS) return;
    const { data } = await S('Page.captureScreenshot', { format: 'png' });
    await mkdir(process.env.SHOTS, { recursive: true });
    await writeFile(path.join(process.env.SHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };

  // Touches. Each call sends only the finger that changed: a touchEnd names the finger that lifts.
  const down = new Map();
  p.touch = (type, id, x, y, at = undefined) => S('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y, id, radiusX: 8, radiusY: 8, force: 0.5 }], timestamp: at });
  p.press = (id, x, y) => { down.set(id, [x, y]); return p.touch('touchStart', id, x, y); };
  p.move = (id, x, y) => { down.set(id, [x, y]); return p.touch('touchMove', id, x, y); };
  p.lift = (id) => { const [x, y] = down.get(id); down.delete(id); return p.touch('touchEnd', id, x, y); };
  p.tap = async (x, y, ms = 40) => { await p.press(9, x, y); await sleep(ms); await p.lift(9); await sleep(60); };
  /** A finger that lifts while still moving. */
  p.flick = async (x, y) => { await p.press(1, x, y); await sleep(30); await p.move(1, x, y + 60); await sleep(30); await p.lift(1); };
  p.click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await S('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
  const at = (find) => p.eval(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  p.center = (selector) => at(`document.querySelector(${JSON.stringify(selector)})`);
  p.tapOn = async (selector) => { const c = await p.center(selector); if (!c) throw new Error('not on screen: ' + selector); await p.tap(...c); };
  p.tapText = async (text) => {
    const c = await at(`[...document.querySelectorAll('button')].find((x) => x.checkVisibility() && x.textContent.trim() === ${JSON.stringify(text)})`);
    if (!c) throw new Error('no button: ' + text);
    await p.tap(...c);
  };
  p.escape = () => S('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  return p;
}

/** In the page: __oscs records every oscillator, __sounding() says what can be heard now, __buzz when it vibrated. */
const SPY = `(() => {
  const oscs = window.__oscs = [], Ctx = window.AudioContext, make = BaseAudioContext.prototype.createOscillator, join = AudioNode.prototype.connect;
  window.AudioContext = class extends Ctx { constructor(...a) { super(...a); window.__ctx = this; } };
  AudioNode.prototype.connect = function (d, ...r) { this.__to ??= d; return join.call(this, d, ...r); };
  BaseAudioContext.prototype.createOscillator = function () {
    const o = make.call(this), rec = { o, on: false, t0: 0, end: Infinity }, now = () => o.context.currentTime;
    const { start, stop, disconnect } = o;
    o.start = (t = 0) => { rec.on = true; rec.t0 = Math.max(t, now()); start.call(o, t); };
    o.stop = (t = 0) => { rec.end = Math.max(t, now()); stop.call(o, t); };
    o.disconnect = (...r) => { rec.on = false; disconnect.apply(o, r); };
    o.addEventListener('ended', () => { rec.on = false; });
    oscs.push(rec);
    return o;
  };
  window.__sounding = (min = 0.02) => oscs.filter((r) => r.on && r.t0 <= __ctx.currentTime && r.o.__to.gain.value > min).map((r) => r.o.frequency.value);
  navigator.vibrate = (ms) => { (window.__buzz ??= []).push([performance.now(), ms]); return true; };
})();`;
