// The ear exercises, down to the pitches they sound.
import { serve, launch, copyApp, sleep, check } from './rig.mjs';
import { PURE, MAJOR, MINOR } from '../notes.js';

const midi = (f) => 69 + 12 * Math.log2(f / 440);
const s = await serve(await copyApp({ 'ear.js': 'window.__ear = () => trial;' }));
const b = await launch();
try {
  const p = await b.page();
  await p.goto(s.url());
  const trial = () => p.eval('({ ...__ear() })');
  const answer = async (v) => { await p.tapOn(`.answers [data-v="${v}"]`); await sleep(40); };
  const stat = () => p.eval(`document.querySelector('.ear-stat').textContent`);
  /** The notes started since the last call: [pitch, start]. */
  const fresh = () => p.eval(`(() => { const r = __oscs.filter((x) => !x.seen); r.forEach((x) => { x.seen = true; }); return r.map((x) => [x.o.frequency.value, x.t0]); })()`).then((l) => l.map(([f, t]) => [midi(f), t]));
  const inTune = (t) => t.tonic + (t.iv === 12 ? 12 : PURE[t.iv ?? 0] / 100);

  // ---------- In tune
  await p.setup({ tab: 'ear', ear: { mode: 'tune' } });
  await answer((await trial()).right);
  check('an answer before listening only plays', !(await trial()).answered && (await trial()).played);
  const went = [];
  for (let k = 0; k < 26; k++) { // someone who hears 12¢, and guesses wrong below that
    const t = await trial(), hears = Math.abs(t.d) >= 12;
    await answer(hears ? t.right : -t.right);
    went.push(Math.abs(t.d));
    if (hears) await sleep(1100); else { await sleep(400); await p.tapOn('.big-play'); }
  }
  check('it closes in on the smallest difference heard', went.slice(12).every((d) => d > 8 && d < 20), went.map((d) => d.toFixed(0)).join(' '));
  check('and says what that is', /^Your limit (9|1[0-6])¢$/.test(await stat()), await stat());
  for (const iv of [0, 5, 7, 12]) {
    for (let k = 0; k < 80 && (await trial()).iv !== iv; k++) for (const m of ['Intervals', 'In tune']) await p.eval(`[...document.querySelectorAll('#tab-ear .seg button')].find((x) => x.textContent === '${m}').click()`);
    await fresh(); await p.tapOn('.big-play');
    const t = await trial(), [[tonic], [other]] = await fresh();
    check(`${iv} semitones: off by just what it says`, t.iv === iv && Math.abs((other - inTune(t)) * 100 - t.d) < 0.2 && Math.abs(tonic - t.tonic) < 0.002, ((other - inTune(t)) * 100).toFixed(1) + '¢');
  }
  const missed = await trial();
  await answer(-missed.right); await p.shot('ear-miss'); await sleep(2700);
  check('after a miss the note slides into tune', (await p.eval('__sounding(0.01)')).some((f) => Math.abs(midi(f) - inTune(missed)) < 0.004));
  await p.setup({ ear: { tune: { ctx: 'pair', cents: 30 } } });
  await p.tapOn('.big-play');
  { const t = await trial(), [[a, ta], [z, tz]] = await fresh(); check('one note after another', Math.abs((z - a) * 100 - t.d) < 0.2 && tz > ta + 1); }

  // ---------- Intervals
  for (const dir of ['up', 'down', 'together']) {
    await p.setup({ ear: { mode: 'intervals', intervals: { dir } } });
    await p.tapOn('.big-play');
    const t = await trial(), [[a, ta], [z, tz]] = await fresh();
    check('an interval, ' + dir, Math.abs(z - a - (dir === 'down' ? -t.right : t.right)) < 0.002 && (dir === 'together' ? tz === ta : tz > ta + 0.7));
  }
  await p.shot('ear-interval');

  // ---------- Degrees
  for (const minor of [false, true]) {
    await p.setup({ ear: { mode: 'degrees', degrees: { minor } } });
    await p.tapOn('.big-play');
    let right = 0;
    const tonics = new Set();
    for (let k = 0; k < 6; k++) {
      await sleep(700);
      const t = await trial();
      tonics.add(t.tonic);
      if (Math.abs(((t.midi - t.tonic) % 12) - PURE[(minor ? MINOR : MAJOR)[t.right]] / 100) < 1e-6) right++;
      await answer(t.right); await sleep(1000);
    }
    check(`degrees, ${minor ? 'minor' : 'major'}: the right notes over one tonic`, right === 6 && tonics.size === 1);
  }
  await answer((await trial()).right); await sleep(200);
  await p.tapText('Rhythm'); await sleep(1800);
  check('leaving the screen: silence, and nothing starts by itself', (await p.eval('__sounding(0.01)')).length === 0);
  check('no errors', !p.errors.length, p.errors.join('\n'));
} finally { s.close(); await b.close(); }
