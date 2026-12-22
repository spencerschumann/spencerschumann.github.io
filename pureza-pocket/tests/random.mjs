// Pokes at everything at random, looking for errors, nonsense on the screen and things that don't fit.
// node tests/random.mjs [phone | small] [steps] [seed]
import { serve, launch, sleep, check, PHONE } from './rig.mjs';

const [, , only, steps = 400, first = Date.now() % 100000] = process.argv;
const s = await serve();
const b = await launch();
try {
  for (const [k, [name, size]] of Object.entries({ phone: PHONE, small: { width: 360, height: 640 } }).entries()) {
    if (only && only !== name) continue;
    let seed = +first + k;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const p = await b.page({ size, dark: k === 1 });
    await p.goto(s.url());
    const did = [];
    let odd = null, wide = null;
    const LIVE = `(e) => e.checkVisibility() && !e.disabled && (!document.querySelector('dialog[open]') || e.closest('dialog'))`;
    for (let n = 0; n < steps && !p.errors.length && !odd && !wide; n++) {
      const sheet = await p.eval(`!!document.querySelector('dialog[open]')`), r = rnd();
      const board = !sheet && await p.eval(`(() => { const r = document.querySelector('.board').getBoundingClientRect(); return r.width ? [r.x, r.y, r.width, r.height] : null; })()`);
      if (board && r < 0.35) { // up to three fingers on the strings
        const [x, y, w, h] = board, at = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => [x + rnd() * w, y + rnd() * h]);
        for (const [i, c] of at.entries()) { await p.press(i, ...c); await sleep(rnd() * 60); }
        for (let i = 0; i < 4; i++) { const f = Math.floor(rnd() * at.length); at[f][1] = Math.max(y, Math.min(y + h, at[f][1] + (rnd() - 0.5) * 80)); await p.move(f, ...at[f]); }
        await sleep(rnd() * 350);
        for (const i of at.keys()) await p.lift(i);
        did.push(at.length + ' fingers');
      } else if (r < 0.45) {
        did.push(await p.eval(`(() => { const l = [...document.querySelectorAll('select')].filter(${LIVE}), e = l[Math.floor(${rnd()} * l.length)]; if (!e) return 'no list'; e.selectedIndex = Math.floor(${rnd()} * e.options.length); e.dispatchEvent(new Event('change', { bubbles: true })); return e.getAttribute('aria-label') + ' = ' + e.options[e.selectedIndex].text; })()`));
      } else if (sheet && r < 0.5) { await p.escape(); did.push('Back'); }
      else {
        const c = await p.eval(`(() => { const l = [...document.querySelectorAll('button, input')].filter(${LIVE}), e = l[Math.floor(${rnd()} * l.length)], r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, e.getAttribute('aria-label') || e.textContent]; })()`);
        await p.tap(c[0], c[1], 20 + rnd() * 60);
        did.push(c[2]);
      }
      if (rnd() < 0.06) await sleep(1500 * rnd());
      if (n % 3) continue;
      odd = await p.eval(`/.{0,30}(undefined|NaN|\\bnull\\b|\\[object|Infinity).{0,20}/.exec(document.body.innerText + [...document.querySelectorAll('main svg, [aria-label]')].map((e) => e.outerHTML).join(' '))?.[0]`);
      wide = await p.eval(`[...document.querySelectorAll('main *, dialog *')].filter((e) => e.checkVisibility() && !e.closest('svg') && (e.getBoundingClientRect().right > innerWidth + 1 || (/^(BUTTON|SELECT|SPAN)$/.test(e.tagName) && e.clientWidth && e.scrollWidth > e.clientWidth + 1))).map((e) => e.className || e.textContent)[0]`);
    }
    const trail = (x) => (x ? x + ', after: ' + did.slice(-10).join(' > ') : '');
    check(`${did.length} random actions at ${size.width}×${size.height}, seed ${+first + k}: no errors`, !p.errors.length, trail(p.errors[0]));
    check('nothing senseless on the screen', !odd, trail(odd));
    check('nothing cut off or off the side', !wide, trail(wide));
    await p.eval(`document.querySelector('dialog')?.close(); Object.defineProperty(document, 'hidden', { get: () => true }); document.dispatchEvent(new Event('visibilitychange'))`);
    await sleep(300);
    check('out of sight the audio rests', (await p.eval('window.__ctx?.state')) !== 'running');
    await p.close();
  }
} finally { s.close(); await b.close(); }
