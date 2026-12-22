// The fingerboard under real touches.
import { serve, launch, copyApp, sleep, check } from './rig.mjs';
import { frac, STRINGS, pure, hz } from '../notes.js';

const NUT = 44, FOOT = 12, FROM = 0, TO = 10.8; // as in fingerboard.js, "Up to fourth"
const s = await serve(await copyApp({ 'fingerboard.js': 'window.__board = () => ({ target, line, recent: S.recent });' }));
const b = await launch();
try {
  const p = await b.page();
  await p.goto(s.url());

  /** Where a pitch is on the screen: string (0 = C), semitones above the open string. */
  const spot = async (si, semis) => {
    const [x, y, w, h] = await p.eval(`(() => { const r = document.querySelector('.board').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
    return [x + (3 - si + 0.5) * w / 4, y + NUT + (frac(semis) - frac(FROM)) / (frac(TO) - frac(FROM)) * (h - NUT - FOOT)];
  };
  const play = async (si, semis, ms = 300, id = 1) => { await p.press(id, ...(await spot(si, semis))); await sleep(ms); await p.lift(id); await sleep(80); };
  const glide = async (si, from, to, ms) => { const n = Math.max(3, Math.round(ms / 16)); for (let k = 1; k <= n; k++) { const u = k / n; await p.move(1, ...(await spot(si, from + (to - from) * u * u * (3 - 2 * u)))); await sleep(10); } };
  const target = () => p.eval(`(({ target: t }) => ({ n: t.n, midi: t.midi, si: t.string, s: t.s }))(__board())`);
  const said = () => p.eval(`document.querySelector('.fb-result > span, .fb-line-text').textContent`);
  const heard = (min) => p.eval(`__sounding(${min ?? 0.02}).map((f) => Math.round(f))`);

  // ---------- Read
  await p.setup({ tab: 'board', board: { mode: 'read' } });
  let t = await target();
  await play(t.si, 0);
  check('an open string is a check, not an answer', (await said()) === '');
  await play(t.si, t.s + 1.5, 90);
  check('nor is a brush', (await said()) === '');
  await play(t.si, t.s + 0.45, 400);
  check('45¢ sharp is measured, with millimeters', /\+4[3-7]¢ · \d+ mm$/.test(await said()), await said());
  await p.shot('read-miss');
  await sleep(1700);
  check('a missed note stays', (await target()).n === t.n);
  await play(t.si, t.s, 400);
  check('until it is found', / [−+]?[0-2]¢$/.test(await said()), await said());
  await sleep(1000);
  const next = await target();
  check('then another comes', next.n !== t.n && next.midi !== t.midi);
  check('only the first try is kept', /^\[4[3-7]\]$/.test(JSON.stringify(await p.eval('__board().recent.read'))));

  const from = next.s > 3 ? next.s - 2 : next.s + 2;
  await p.press(1, ...(await spot(next.si, from)));
  await glide(next.si, from, next.s, 200);
  await sleep(380); await p.lift(1); await sleep(80);
  check('after a slide, where it settled counts', / [−+]?[0-2]¢$/.test(await said()), await said());

  await sleep(950);
  t = await target();
  await p.press(1, ...(await spot((t.si + 1) % 4, 5))); await sleep(100); // left lying on another string
  await play(t.si, t.s, 350, 2);
  await sleep(1200);
  await p.lift(1); await sleep(100);
  check('a finger down since before the note is no answer to it', (await said()) === '' && (await target()).n !== t.n);

  let there = null;
  for (let k = 0; k < 60 && !there; k++) { // a note that this part of the strings has twice
    await p.reload();
    t = await target();
    there = t.s >= 8 && t.si < 3 ? [t.si + 1, t.s - 7] : t.s <= 3 && t.si > 0 ? [t.si - 1, t.s + 7] : null;
  }
  const tries = await p.eval('__board().recent.read.length');
  await play(...there, 350);
  check('the right note on another string is told apart', /, wrong string$/.test(await said()), await said());
  await play(t.si, t.s, 350);
  check('and is not a try', / [−+]?[0-2]¢$/.test(await said()) && (await p.eval('__board().recent.read.length')) === tries + 1, await said());

  // ---------- sound: one note for each string
  await p.tapText('Free');
  await p.press(1, ...(await spot(1, 2))); await sleep(120);
  await p.press(2, ...(await spot(1, 5))); await sleep(150);
  check('of two fingers on a string, the one nearer the bridge sounds', (await heard()).join() === String(Math.round(hz(48))), (await heard()).join());
  await p.lift(2); await sleep(150);
  check('lifting it uncovers the one behind', (await heard()).join() === String(Math.round(hz(45))), (await heard()).join());
  await p.press(3, ...(await spot(2, 0))); await sleep(120);
  check('two strings sound together', (await heard()).length === 2);
  await p.shot('free');
  await p.lift(3); await p.lift(1); await sleep(1800);
  check('and all is quiet at the end', (await heard()).length === 0);
  const clefs = [];
  await p.press(1, ...(await spot(2, 1)));
  for (let s = 1; s <= 10; s += 0.5) { await p.move(1, ...(await spot(2, s))); await sleep(25); clefs.push(await p.eval(`document.querySelector('.fb-staff path').getAttribute('d')`)); }
  await p.lift(1);
  check('sliding up a string, the clef changes once at most', clefs.filter((c, k) => k && c !== clefs[k - 1]).length <= 1);

  let lost = 0;
  for (const mode of ['Read', 'Free', 'Tune', 'Free', 'Read', 'Free']) {
    await p.flick(...(await spot(1, 4)));
    await p.tapText(mode);
    if (!(await p.eval(`[...document.querySelectorAll('#tab-board [aria-checked=true]')].some((e) => e.textContent === '${mode}')`))) lost++;
  }
  check('a button right after a flick on a string works', !lost, lost + ' of 6 lost');

  // ---------- Match
  await p.tapText('Match'); await sleep(500);
  check('Match sounds its note and does not name it', (await heard()).length === 1 && !/[A-G][♯♭]?\d/.test(await p.eval(`document.querySelector('.fb-prompt').textContent`)));

  // ---------- over a drone
  await p.setup({ board: { mode: 'read', drone: true, tonic: 2, minor: false } });
  let right = 0;
  for (let k = 0; k < 6; k++) {
    const q = await target();
    await play(q.si, pure(q.midi, 2) - STRINGS[q.si].midi, 330);
    if (/ [−+]?[01]¢$/.test(await said())) right++;
    await sleep(1000);
  }
  check('over a drone the pure note is the right one', right === 6, right + ' of 6');
  await p.shot('drone');
  const drone = (await heard()).length;
  await p.tapText('Rhythm'); await sleep(900);
  check('leaving the screen stops the drone', drone > 0 && (await heard()).length === 0);

  // ---------- Tune
  const notes = () => p.eval('__board().line.notes.map((n) => n.midi)');
  const place = (midi) => STRINGS.map((x, i) => [i, midi - x.midi]).filter(([, q]) => q >= 1 && q <= 8).sort((a, z) => a[1] - z[1])[0];
  const playLine = async (err = () => 0) => { const L = await notes(); for (let k = 0; k < L.length; k++) { const open = STRINGS.findIndex((x) => x.midi === L[k]); if (open >= 0 && !err(k)) await play(open, 0, 150); else { const [si, q] = place(L[k]); await play(si, q + err(k), 200); } } };
  await p.setup({ tab: 'board', board: { mode: 'tune', drone: false, tune: { id: 'ode', key: 2 } } });
  await playLine((k) => k * 0.05);
  check('a hand that creeps sharp is told so', /^Drifts sharp by 3\d¢$/.test(await said()), await said());
  await p.shot('tune-drift');
  await p.tapOn('[aria-label="Next line"]');
  const [si, q] = place((await notes())[0]);
  await play(si, q + 2, 250);
  check('another note is named', /^Played E3$/.test(await said()), await said());
  await play(0, 0, 250);
  check('an open string to check against is not a wrong note', /^Played E3$/.test(await said()), await said());
  await playLine();
  check('wrong notes are counted', (await said()) === '1 wrong note, the rest in tune', await said());

  await p.setup({ board: { tune: { id: 'scale', key: 2 } } });
  await p.tapOn('[aria-label="Next line"]'); // down from D4: D C♯ B on the A string, A open, G F♯ E on the D string, D open
  await p.press(1, ...(await spot(3, 5))); await sleep(260); await glide(3, 5, 4.08, 140); await sleep(260); await glide(3, 4.08, 1.94, 180); await sleep(280); await p.lift(1); await sleep(60);
  check('shifting on one finger plays each note', (await p.eval('__board().line.i')) === 3);
  await play(3, 0, 150);
  await p.press(1, ...(await spot(2, 8))); await sleep(200); await glide(2, 8, 3.5, 500); await glide(2, 3.5, 5, 250); await sleep(260); await glide(2, 5, 4, 150); await sleep(260); await glide(2, 4, 2, 200); await sleep(260); await p.lift(1); await sleep(60);
  await play(2, 0, 150);
  check('sliding past a note in search of it does not', (await said()) === 'In tune', await said());

  // ---------- every choice there is: a stored one that fails would fail at every start
  await p.tapOn('[aria-label="Fingerboard options"]'); await sleep(200);
  const [choices, bad] = await p.eval(`(() => {
    const list = (label) => document.querySelector('dialog select[aria-label="' + label + '"]'), bad = [];
    const set = (label, v) => { const e = list(label); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
    const all = (label) => [...list(label).options].map((o) => o.value);
    let n = 0;
    for (const where of all('Where on the strings')) { set('Where on the strings', where);
      for (const tune of all('Tune')) { set('Tune', tune);
        for (const key of all('Key')) { set('Key', key); n++;
          try { if (document.querySelectorAll('.fb-line .ev').length !== __board().line.notes.length) throw 0; } catch { bad.push(where + ' ' + tune + ' ' + key); } } } }
    return [n, bad];
  })()`);
  check('every tune, in every key and region, comes up', choices > 600 && !bad.length, choices + ' tried ' + bad.slice(0, 5).join(', '));
  await p.escape();
  check('no errors', !p.errors.length, p.errors.slice(0, 3).join('\n'));
} finally { s.close(); await b.close(); }
