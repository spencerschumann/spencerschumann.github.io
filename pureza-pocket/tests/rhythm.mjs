// Rhythm: whole runs, with touches timed to the millisecond against the clicks.
// node tests/rhythm.mjs [read | others]
import { serve, launch, copyApp, sleep, check } from './rig.mjs';
import { METERS, onsets } from '../patterns.js';

const s = await serve(await copyApp({ 'rhythm.js': 'window.__rhythm = () => ({ bars, result, S });' }));
const b = await launch();
const now = () => performance.timeOrigin + performance.now();
const until = async (t) => { while (t - now() > 18) await sleep(t - now() - 15); while (now() < t) { /* nearly there */ } };
try {
  const p = await b.page();
  await p.goto(s.url());
  const AUDIO = `(await import('/pureza-pocket/audio.js'))`, CLICKS = '[1760, 1320, 1100].includes(Math.round(r.o.frequency.value))';
  /** When audio time t is heard, in epoch ms. */
  const heardAt = (t) => p.eval(`(async () => performance.timeOrigin + (${t} - ${AUDIO}.perfToCtx(0)) * 1000)()`);
  const clicks = () => p.eval(`__oscs.filter((r) => ${CLICKS} && r.t0 > __ctx.currentTime - 0.5).map((r) => r.t0)`);
  const padAt = () => p.eval(`(() => { const r = document.querySelector('.pad').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.75]; })()`);
  const running = () => p.eval(`!!document.querySelector('.pad .stop')`);
  const text = (selector) => p.eval(`document.querySelector('${selector}')?.textContent`);
  const said = () => text('.result');

  /** Press Start and play what is asked: err(o, k) seconds late, each note held for `hold` of its length, `lag` on all of it. */
  async function run({ err = () => 0, hold = 0.85, lag = 0, watch = [] } = {}) {
    const { bars, S } = await p.eval(`(({ bars, S: { mode, meter, bpm, silent } }) => ({ bars, S: { mode, meter, bpm, silent } }))(__rhythm())`);
    await p.eval('__oscs.length = 0');
    await p.tapText(await p.eval(`[...document.querySelectorAll('.pad button')].find((x) => /Start|Again/.test(x.textContent)).textContent`));
    for (let k = 0; k < 150 && !(await clicks()).length; k++) await sleep(20); // laid out once sound is on
    await sleep(120);
    const m = METERS[S.meter], spb = 60 / S.bpm, bar = m.beats * spb, start = await heardAt(Math.min(...(await clicks())));
    const mine = (bar < 2 ? 2 : 1) * bar + (S.mode === 'echo' ? bars.length * bar : 0);
    const acts = watch.map((t) => [t]);
    const touch = (t, length, id) => acts.push([t, 'touchStart', id], [t + length, 'touchEnd', id]);
    if (S.mode === 'pulse') for (let k = 0; k < (3 * (2 + S.silent) + 1) * m.beats; k++) touch(mine + k * spb + err(k, spb) + lag, 0.1, 1);
    else onsets(bars, S.meter).forEach((o, k) => touch(mine + o.tick * spb / m.beatTicks + err(o, k) + lag, o.ticks * spb / m.beatTicks * hold, 1 + (k % 2)));
    acts.sort((a, z) => a[0] - z[0]);
    const saw = [], [x, y] = await padAt();
    for (const [t, type, id] of acts) {
      const at = start + t * 1000;
      await until(at);
      if (type) await p.touch(type, id, x, y, at / 1000);
      else saw.push([await text('.phase'), await text('.count')]);
    }
    for (let k = 0; k < 60 && (await running()); k++) await sleep(100);
    await sleep(80);
    return { bars, saw, said: await said(), ...(await p.eval(`(({ score, line, shift }) => ({ score, line, shift }))(__rhythm().result)`)) };
  }

  const parts = {
    async read() {
      // ---------- Read
      await p.setup({ rhythm: { mode: 'read', level: 3, meter: '4/4', bpm: 90, bars: 2 } });
      let r = await run({ watch: [0.1, 0.1 + (60 / 90) * 2] });
      check('played in time', r.score >= 97 && r.line === 'Steady', r.said);
      check('the count-in counts', r.saw.map((x) => x[1]).join() === '1,3');
      const early = await p.eval(`(async () => {
        const c0 = ${AUDIO}.perfToCtx(0), at = __oscs.filter((r) => ${CLICKS}).map((r) => (r.t0 - c0) * 1000);
        return __buzz.map(([t]) => Math.min(...at.map((c) => Math.abs(c - t))));
      })()`);
      check('even in the first run after opening, it vibrates with every click', early.length === 12 && early.every((d) => d < 40), early.map(Math.round).join(' ') + ' ms ahead');

      let lost = 0;
      for (let k = 0; k < 5; k++) {
        const was = await p.eval('JSON.stringify(__rhythm().bars)');
        await p.flick(...(await padAt()));
        await p.tapText('New');
        if ((await p.eval('JSON.stringify(__rhythm().bars)')) === was) lost++;
      }
      check('a button right after a flick on the pad works', !lost, lost + ' of 5 lost');

      const entries = async () => { const o = onsets(await p.eval('__rhythm().bars'), '4/4'); return [o.filter((x) => x.prevRest).length, o.filter((x) => !x.prevRest).length]; };
      for (let k = 0; k < 60; k++) { const [after, others] = await entries(); if (after >= 2 && others >= 2) break; await p.tapText('New'); }
      r = await run({ err: (o) => (o.prevRest ? 0.075 : 0) });
      check('late entries are named', /^Entries after rests [6-9]0 ms late/.test(r.line), r.said);
      await p.shot('rhythm-late');
      r = await run({ lag: 0.11 });
      check('everything late: it offers to measure the lag again', /^All 1[01]0 ms late/.test(r.line) && /Recalibrate/.test(r.said), r.said);
      await p.setup({ settings: { tap: { ms: 110 } } });
      r = await run({ lag: 0.11 });
      check('a measured lag is taken off', r.score >= 97, r.said);

      // ---------- Stop
      for (const [mode, how] of [['read', 'touch'], ['read', 'mouse'], ['echo', 'a second finger']]) {
        await p.setup({ rhythm: { mode, level: 2, bpm: 90 } });
        await p.tapText('Start'); await sleep(mode === 'echo' ? 3500 : 700);
        const stop = await p.center('.pad .stop');
        if (how === 'mouse') await p.click(...stop);
        else {
          if (how !== 'touch') await p.press(1, ...(await padAt()));
          await p.press(2, ...stop); await sleep(40); await p.lift(2);
          if (how !== 'touch') await p.lift(1);
        }
        await sleep(500);
        const left = await p.eval('__oscs.filter((r) => r.on).length');
        check(`Stop by ${how} in ${mode}: over, and nothing left to sound`, !(await running()) && left === 0, left + ' left');
      }
    },

    async others() {
      // ---------- Echo, in 3/4 at 100: two bars of count, two to hear, two to play
      await p.setup({ rhythm: { mode: 'echo', level: 4, meter: '3/4', bpm: 100 } });
      let r = await run({ watch: [0.3, 3.1, 6.4, 6.7, 7.3] });
      check('Echo, played in time', r.score >= 97, r.said);
      check('Listen, then Your turn from one beat before', r.saw.map((x) => x[0]).join() === 'Listen,Listen,Listen,Your turn,Your turn', r.saw.map((x) => x[0]).join());

      // ---------- 6/8 with sixteenths
      await p.setup({ rhythm: { mode: 'read', level: 5, meter: '6/8', bpm: 60, click: 'sub' } });
      r = await run({ hold: 0.6 });
      check('6/8 with sixteenths, played in time', r.score >= 95, r.said);

      // ---------- Pulse: 3% fast in the silence
      await p.setup({ rhythm: { mode: 'pulse', meter: '4/4', bpm: 120, silent: 2, click: 'beats' } });
      r = await run({ lag: 0.09, err: (k, spb) => (k % 16 >= 8 ? -((k % 16) - 7) * spb * 0.03 : 0), watch: [8.2, 11.2] });
      check('a rushed silence is measured', /^12[34] bpm in silence \(\+[34]\)/.test(r.line), r.said);
      check('it says to keep going, and gives no beat', r.saw.map((x) => x.join('/')).join() === 'Keep going/,/3', r.saw.map((x) => x.join('/')).join());
      await p.shot('rhythm-pulse');

      // ---------- the phone's lag
      await p.setup({ rhythm: { mode: 'read', bpm: 90 } });
      await p.eval(`(async () => { const { state, save } = await import('/pureza-pocket/store.js'); state.settings.tap = null; save(); __oscs.length = 0; })()`);
      await p.tapText('Start'); await sleep(700);
      await p.tapText('Ear'); await sleep(150);
      await p.tapText('Rhythm'); await sleep(150);
      await p.eval('__oscs.length = 0');
      await p.tapText('Start');
      for (let k = 0; k < 150 && !(await clicks()).length; k++) await sleep(20);
      await sleep(120);
      check('the first Start measures the lag, and again if it was left', (await text('.phase')) === 'Tap with the clicks');
      {
        const at = (await clicks()).sort((a, z) => a - z), [x, y] = await padAt();
        for (let k = 0; k < at.length; k++) {
          const t = (await heardAt(at[k])) + 135 + ((k % 3) - 1) * 12;
          await until(t);
          await p.touch('touchStart', 1, x, y, t / 1000); await p.touch('touchEnd', 1, x, y, t / 1000 + 0.06);
        }
        await sleep(1200);
      }
      check('and finds it', /1[34]\d ms/.test(await said()), await said());
      await p.tapOn('#gear'); await sleep(250);
      await p.tapText('Measure'); await sleep(700);
      check('it can be measured in Settings', (await text('.cal-host .phase')) === 'Tap with the clicks');
      await p.escape(); await sleep(400);
      const kept = await p.eval(`(async () => (await import('/pureza-pocket/store.js')).state.settings.tap.ms)()`);
      check('Back stops that and keeps the old value', !(await p.eval(`!!document.querySelector('dialog')`)) && (await p.eval('__oscs.filter((r) => r.on).length')) === 0 && kept > 130 && kept < 150, kept + ' ms');

      await p.tapText('Start'); await sleep(600);
      await p.tapText('Ear'); await sleep(250);
      await p.tapText('Rhythm'); await sleep(150);
      check('leaving the screen ends a run', !(await running()));
    },
  };
  await p.setup({ tab: 'rhythm', settings: { tap: { ms: 0 } } });
  for (const [name, part] of Object.entries(parts)) if (!process.argv[2] || process.argv[2] === name) await part();
  check('no errors', !p.errors.length, p.errors.join('\n'));
} finally { s.close(); await b.close(); }
