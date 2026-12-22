// Pitches, tunes, rhythms and scoring, tried with simulated players. No browser.
import * as N from '../notes.js';
import * as T from '../tunes.js';
import * as R from '../patterns.js';
import * as J from '../timing.js';
import { CLEFS, clefFor, scoreClef, suits, noteSvg, lineSvg, rhythmSvg } from '../notation.js';
import { readFile } from 'node:fs/promises';
import { check } from './rig.mjs';

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const many = (n, f) => Array.from({ length: n }, f);
const med = (x) => [...x].sort((a, b) => a - b)[x.length >> 1];
const pct = (x) => Math.round(100 * x) + '%';

/* ---------- rhythm patterns ---------- */
{
  let bad = 0;
  for (const meter of Object.keys(R.METERS)) for (const [level] of R.LEVELS) for (const bars of [1, 2, 4]) for (let n = 0; n < 60; n++) {
    const m = R.METERS[meter], p = R.generate({ level, meter, bars }), flat = p.flat();
    for (const bar of p) {
      let t = 0;
      for (const ev of bar) { if (ev.start !== t) bad++; t += ev.ticks; }
      if (t !== m.beats * m.beatTicks) bad++;
      if (bar.length > 2 && bar.every((ev) => !ev.rest && !ev.dot && ev.base === bar[0].base)) bad++;
    }
    if (p[0][0].full || p.at(-1)[0].full) bad++; // a bar of rest is for the middle
    flat.forEach((ev, k) => { if (ev.i !== k || (ev.tie && (!flat[k + 1] || flat[k + 1].rest))) bad++; });
    if (!R.onsets(p, meter).length) bad++;
  }
  check('patterns add up in every meter and level, and none is one note over and over', bad === 0);
}

/* ---------- what the taps say ---------- */
/** Plays a fresh pattern: how(e, i, exp) gives the tap for a note, or null. Returns the verdict and the pattern. */
const play = (level, how, bars = 4, bpm = 80, meter = '4/4') => {
  const spt = 60 / bpm / R.METERS[meter].beatTicks;
  const exp = R.onsets(R.generate({ level, meter, bars }), meter).map((o) => ({ t: 10 + o.tick * spt, endT: 10 + (o.tick + o.ticks) * spt, o }));
  return { ...J.judgeNotes(exp, exp.map(how).filter(Boolean).sort((a, b) => a.t - b.t)), exp };
};
const tap = (t, len = 0.1) => ({ t, up: t + len });
const share = (runs, re) => runs.filter((r) => re.test(r.line)).length / runs.length;
const says = (name, runs, re, least) => check(name, share(runs, re) >= least, pct(share(runs, re)));

says('a steady player is told so', many(300, () => play(5, (e) => tap(e.t + gauss() * 0.012))), /^Steady$/, 0.95);
{
  const runs = many(800, () => play(3, (e) => tap(e.t + (e.o.prevRest ? 0.075 : 0) + gauss() * 0.012), 2))
    .filter((r) => { const n = r.exp.filter((e) => e.o.prevRest).length; return n >= 2 && n < r.exp.length; });
  says('late entries after rests are named', runs, /^Entries after rests \d+ ms late/, 0.95);
  check('and never taken for everything being late', share(runs, /^All/) === 0);
}
says('rushed sixteenths are named', many(300, () => play(5, (e) => tap(e.t - (e.o.ev.base === 's' && e.o.offBeat ? 0.06 : 0) + gauss() * 0.01))), /^Sixteenths \d+ ms early/, 0.6);
says('speeding up is named', many(300, () => play(2, (e, i, x) => tap(e.t - 0.16 * ((e.t - 10) / (x.at(-1).t - 10)) + gauss() * 0.01))), /^Speeding up/, 0.8);
says('holding into the rests is named', many(300, () => play(3, (e) => ({ t: e.t + gauss() * 0.012, up: e.endT + 0.16 + gauss() * 0.02 }))), /^Held 1\d0 ms into/, 0.8);
says('short taps are left alone', many(300, () => play(3, (e) => tap(e.t + gauss() * 0.012, 0.07))), /^(?!.*Held)/, 1);
says('a missed note is counted', many(300, () => play(2, (e, i) => (i === 2 ? null : tap(e.t + gauss() * 0.012)))), /1 missed/, 1);
{
  const runs = many(300, () => play(2, (e) => tap(e.t + 0.11 + gauss() * 0.012)));
  says('a lag on everything is called that', runs, /^All \d+ ms late/, 0.95);
  check('and measured', Math.abs(med(runs.map((r) => r.shift)) - 110) < 6, med(runs.map((r) => r.shift)) + ' ms');
}
{
  const exp = () => [0, 0.75, 1.5].map((t) => ({ t: 10 + t, endT: 10.75 + t, o: { ev: { base: 'q' } } })), taps = exp().map((e) => tap(e.t));
  const closing = J.judgeNotes(exp(), [...taps, tap(13)], 13), inRest = J.judgeNotes(exp(), [...taps, tap(12.6)], 13);
  check('landing on the closing downbeat is no extra tap; one in the last rest is', closing.line === 'Steady' && /1 extra/.test(inRest.line));
}

/* ---------- keeping the pulse ---------- */
for (const [bpm, drift, lag, silentBars] of [[80, 0, 0, 2], [80, 0, 0.18, 2], [80, 0.025, 0.06, 2], [60, -0.04, 0.2, 4], [120, 0.05, 0, 4]]) {
  const spb = 60 / bpm;
  const said = many(200, () => {
    const exp = [];
    for (const [beats, silent] of [...many(3, () => [[8, false], [silentBars * 4, true]]).flat(), [4, false]]) for (let k = 0; k < beats; k++) exp.push({ t: 5 + exp.length * spb, silent });
    let own = 0;
    const taps = exp.map((e) => { if (e.silent) own += spb * (1 / (1 + drift) - 1); else own *= 0.25; return { t: e.t + own + lag + gauss() * 0.01 }; });
    return +/(\d+) bpm/.exec(J.judgePulse(exp, taps, spb).line)[1];
  });
  check(`pulse at ${bpm}, ${drift * 100}% off in ${silentBars} silent bars, ${lag * 1000} ms of lag`, Math.abs(med(said) - bpm * (1 + drift)) <= 1, med(said) + ' bpm');
}

/* ---------- the phone's lag ---------- */
const clicks = many(14, (_, k) => 3 + k * 0.75);
for (const [lag, sd] of [[-0.04, 0.02], [0.02, 0.015], [0.14, 0.025], [0.31, 0.03], [0.52, 0.03]]) {
  const got = many(300, () => J.steadyLag(clicks.map((c) => c + lag + gauss() * sd).filter(() => Math.random() > 0.05), clicks, 0.75)).filter(Boolean);
  const off = got.map((e) => Math.abs(e.ms - lag * 1000)).sort((a, b) => a - b);
  check(`a lag of ${lag * 1000} ms is found`, got.length > 280 && off[Math.floor(off.length * 0.95)] < 25, `95% within ${off[Math.floor(off.length * 0.95)]} ms`);
}
check('random tapping is no measurement', many(200, () => J.steadyLag(many(16, () => 3 + Math.random() * 10).sort((a, b) => a - b), clicks, 0.75)).filter(Boolean).length <= 6);

/* ---------- pitches and tunes ---------- */
check('spelling', N.nameOf(N.spell(61)) === 'C♯4' && N.nameOf(N.spell(61, true)) === 'D♭4' && N.nameOf(N.spellAs(59, 0)) === 'C♭4');
check('pure thirds and fifths over D', Math.abs(N.pure(54, 2) - 53.86) < 1e-9 && Math.abs(N.pure(57, 2) - 57.02) < 1e-9 && N.pure(38, 2) === 38);
const sig = (fifths) => { const { accs, order } = N.signature(fifths); return order.map((l) => 'CDEFGAB'[l] + (accs[l] > 0 ? '#' : 'b')).join(' '); };
check('key signatures', sig(N.fifthsOf(9, false)) === 'F# C# G#' && sig(N.fifthsOf(3, false)) === 'Bb Eb Ab' && sig(N.fifthsOf(2, true)) === 'Bb' && sig(N.fifthsOf(4, true)) === 'F#');
{
  const src = await readFile(new URL('../fingerboard.js', import.meta.url), 'utf8');
  const places = new Function(`return {${/const PLACES = \{([\s\S]*?)\n\};/.exec(src)[1]}}`)(), never = [];
  let furthest = 0;
  for (const [name, v] of Object.entries(places)) for (const tune of T.TUNES) {
    const playable = (m) => N.STRINGS.some((x) => { const s = m - x.midi; return s === 0 || (s >= Math.max(1, v.from) && s <= v.to); });
    if (T.chooseTonic(tune, 'any', playable, v.center) == null) never.push(name + ' ' + tune.id);
    for (let pc = 0; pc < 12; pc++) {
      const tonic = T.chooseTonic(tune, pc, playable, v.center);
      if (tonic == null) continue;
      const steps = tune.lines.flatMap((_, k) => T.buildLine(tune, k, tonic)).map((n) => n.sp.step), { bottom } = CLEFS[scoreClef(steps, ['bass', 'tenor'])];
      furthest = Math.max(furthest, bottom - Math.min(...steps), Math.max(...steps) - bottom - 8);
    }
  }
  check('every tune can be played in every region of the strings', !never.length, never.join(', '));
  check('and stays near the staff', furthest <= 8, (furthest / 2) + ' ledger lines at most');
}

/* ---------- engraving ---------- */
{
  const bad = new Set(), clefs = Object.keys(CLEFS);
  const draw = (what, f) => { try { if (/NaN|undefined/.test(f())) bad.add(what); } catch { bad.add(what); } };
  for (const tune of T.TUNES) for (let pc = 0; pc < 12; pc++) for (const clef of clefs) tune.lines.forEach((_, k) => {
    draw(`${tune.name} in ${N.keyName(pc, tune.minor)}`, () => lineSvg(T.buildLine(tune, k, 48 + pc), clef, N.fifthsOf(pc, tune.minor), 0));
  });
  for (let m = 36; m <= 77; m++) for (const flat of [false, true]) for (const clef of clefs) draw(N.nameOf(N.spell(m, flat)), () => noteSvg(N.spell(m, flat), clef));
  for (const meter of Object.keys(R.METERS)) for (const [level] of R.LEVELS) for (const bars of [1, 2, 4]) for (let n = 0; n < 20; n++) draw(`level ${level} in ${meter}`, () => rhythmSvg(R.generate({ level, meter, bars }), R.METERS[meter]));
  check('everything can be drawn: tunes in every key, all notes, all kinds of rhythm', !bad.size, [...bad].join(', '));
}

{
  const bad = [], sets = [['bass'], ['tenor'], ['treble'], ['bass', 'tenor'], ['tenor', 'treble'], ['bass', 'tenor', 'treble']];
  for (let step = 14; step <= 37; step++) for (const on of sets) for (let n = 0; n < 12; n++) { // C2 to E5
    const c = clefFor(step, on), plain = clefFor(step, on, true);
    if (!suits(step, c) || plain !== clefFor(step, on, true) || (on.some((k) => suits(step, k)) && !(on.includes(c) && on.includes(plain)))) bad.push(step + ' ' + on);
  }
  check('a note comes in a clef that is switched on and that a score would use', !bad.length && clefFor(17, ['bass', 'tenor']) === 'bass' && clefFor(33, ['bass', 'tenor']) === 'tenor', [...new Set(bad)].join(', '));
}

/* ---------- what a line of notes says ---------- */
const names = many(9, (_, k) => 'N' + k), hears = (offs) => T.lineInsight(offs, names).text;
check('drift, a constant error, one bad note, and none', /^Drifts sharp by 2\d¢$/.test(hears([0, 3, 7, 10, 15, 18, 22, 26])) && hears([-14, -16, -15, -17, -13, -15]) === 'All 15¢ flat'
  && hears([2, -3, 1, 38, 0, -2]) === 'N3 38¢ sharp' && hears([2, -3, null, 4, 0, -5]) === 'In tune');
const chance = many(4000, () => hears(many(8, () => Math.round(gauss() * 10)))).filter((t) => /Drifts/.test(t)).length / 4000;
check('chance seldom looks like drift', chance < 0.07, pct(chance) + ' of lines');
