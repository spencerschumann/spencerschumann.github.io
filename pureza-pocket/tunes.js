// Well-known tunes to find on the fingerboard by ear: the notes only, no rhythm.
// Each line is scale degrees 1–7; ' and , move one an octave up or down, # and b alter it.
// All are traditional or long out of copyright.
import { MAJOR, MINOR, spellAs, tonicSpelling } from './notes.js';
import { mean, median, pick } from './util.js';

export const TUNES = [
  { id: 'scale', name: 'Scale', lines: ["1 2 3 4 5 6 7 1'", "1' 7 6 5 4 3 2 1"] },
  { id: 'minor', name: 'Minor scale', minor: true, lines: ["1 2 3 4 5 #6 #7 1'", "1' 7 6 5 4 3 2 1"] },
  { id: 'arpeggio', name: 'Arpeggio', lines: ["1 3 5 1' 5 3 1", "1 4 6 1' 6 4 1"] },
  { id: 'ode', name: 'Ode to Joy', lines: ['3 3 4 5 5 4 3 2', '1 1 2 3 3 2 2', '3 3 4 5 5 4 3 2', '1 1 2 3 2 1 1', '2 2 3 1 2 3 4 3 1', '2 3 4 3 2 1 2 5,', '3 3 4 5 5 4 3 2', '1 1 2 3 2 1 1'] },
  { id: 'twinkle', name: 'Twinkle, Twinkle', lines: ['1 1 5 5 6 6 5', '4 4 3 3 2 2 1', '5 5 4 4 3 3 2', '5 5 4 4 3 3 2', '1 1 5 5 6 6 5', '4 4 3 3 2 2 1'] },
  { id: 'row', name: 'Lightly Row', lines: ['5 3 3 4 2 2', '1 2 3 4 5 5 5', '5 3 3 4 2 2', '1 3 5 5 1', '2 2 2 2 2 3 4', '3 3 3 3 3 4 5', '5 3 3 4 2 2', '1 3 5 5 1'] },
  { id: 'jacques', name: 'Frère Jacques', lines: ['1 2 3 1 1 2 3 1', '3 4 5 3 4 5', '5 6 5 4 3 1', '5 6 5 4 3 1', '1 5, 1 1 5, 1'] },
  { id: 'birthday', name: 'Happy Birthday', lines: ['5, 5, 6, 5, 1 7,', '5, 5, 6, 5, 2 1', '5, 5, 5 3 1 7, 6,', '4 4 3 1 2 1'] },
  { id: 'grace', name: 'Amazing Grace', lines: ['5, 1 3 1 3 2 1 6, 5,', '5, 1 3 1 3 2 5', '3 5 3 1 3 2 1 6, 5,', '5, 1 3 1 3 2 1'] },
  { id: 'danny', name: 'Londonderry Air', lines: ['7, 1 2 3 2 3 6', '5 3 2 1 6,', '1 3 4 5 6 5 3 1 3 2', '7, 1 2 3 2 3 6', '5 3 2 1 6,', '7, 1 2 3 4 3 2 1 2 1'] },
  { id: 'greensleeves', name: 'Greensleeves', minor: true, lines: ['1 3 4 5 6 5', '4 2 7, 1 2', '3 1 1 #7, 1 2 #7, 5,', '1 3 4 5 6 5', '4 2 7, 1 2', '3 2 1 #7, #6, #7, 1', '7 7 #6 5 4 2 7, 1 2', '3 2 1 #7, #6, #7, 1'] },
  { id: 'largo', name: 'New World Largo', lines: ['3 5 5 3 2 1', '2 3 5 3 2', '3 5 5 3 2 1', '2 3 2 1 1', "6 1' 1' 7 5 6", "6 1' 7 5 6"] },
  { id: 'swan', name: 'The Swan (opening)', lines: ["1' 7 3 6 5 1 2 3 4"] },
  { id: 'bach', name: 'Bach Prelude (opening)', lines: ['1, 5, 3 2 3 5, 3 5,', '1, 6, 4 3 4 6, 4 6,', '1, 7, 4 3 4 7, 4 7,'] },
];
export const tuneById = (id) => TUNES.find((t) => t.id === id) || TUNES[3];

/** "#6," -> { deg: 5, semis above the tonic: 9 − 12 }. */
function parse(tok, minor) {
  const m = /^([#b]?)([1-7])([',]*)$/.exec(tok);
  const deg = +m[2] - 1;
  const oct = [...m[3]].reduce((a, c) => a + (c === "'" ? 1 : -1), 0);
  return { deg, semis: (minor ? MINOR : MAJOR)[deg] + (m[1] === '#' ? 1 : m[1] === 'b' ? -1 : 0) + 12 * oct };
}
const parsed = (tune, k) => tune.lines[k].split(' ').map((t) => parse(t, tune.minor));

/** The notes of line `k` with the tonic on MIDI note `tonic`: [{ midi, sp }]. */
export function buildLine(tune, k, tonic) {
  const t = tonicSpelling(((tonic % 12) + 12) % 12, tune.minor);
  return parsed(tune, k).map(({ deg, semis }) => ({ midi: tonic + semis, sp: spellAs(tonic + semis, (t.letter + deg) % 7) }));
}

const FRIENDLY = { major: [0, 2, 7, 9, 5, 10, 3, 4], minor: [2, 9, 4, 7, 11, 0] };

/**
 * A tonic (MIDI) that keeps every note playable and the tune near `center`.
 * key: a pitch class, or 'any' for one of the usual cello keys other than `avoid`.
 */
export function chooseTonic(tune, key, playable, center, avoid = null) {
  const semis = tune.lines.flatMap((_, k) => parsed(tune, k).map((n) => n.semis));
  const mid = mean(semis);
  const best = (pc) => {
    let b = null;
    for (let tonic = pc + 24; tonic <= 96; tonic += 12) {
      if (!semis.every((s) => playable(tonic + s))) continue;
      const cost = Math.abs(tonic + mid - center);
      if (!b || cost < b.cost) b = { tonic, cost };
    }
    return b;
  };
  if (key !== 'any') return best(key)?.tonic ?? null;
  const all = (tune.minor ? FRIENDLY.minor : FRIENDLY.major).filter((pc) => pc !== avoid).map(best).filter(Boolean);
  return all.length ? pick(all).tonic : null;
}

/**
 * What one line of notes says about the hand, most telling thing first.
 * offs: cents off for each note found (null = an open string); names: what to call them.
 */
export function lineInsight(offs, names) {
  const pts = offs.map((d, i) => [i, d]).filter(([, d]) => d != null);
  if (!pts.length) return { text: 'All open strings', cls: 'good' };
  const ds = pts.map((p) => p[1]);
  const typical = median(ds.map(Math.abs));
  const way = (d) => (d > 0 ? 'sharp' : 'flat');
  if (pts.length >= 5) {
    // Does the hand creep? A straight line through the misses, and how much of them it explains.
    const mx = mean(pts.map((p) => p[0])), my = mean(ds);
    const sxx = pts.reduce((a, [x]) => a + (x - mx) ** 2, 0);
    const slope = pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0) / sxx;
    const all = ds.reduce((a, y) => a + (y - my) ** 2, 0);
    const left = pts.reduce((a, [x, y]) => a + (y - my - slope * (x - mx)) ** 2, 0);
    const drift = slope * (pts[pts.length - 1][0] - pts[0][0]);
    if (Math.abs(drift) >= 15 && all > 0 && 1 - left / all >= 0.5) return { text: `Drifts ${way(drift)} by ${Math.round(Math.abs(drift))}¢`, cls: Math.abs(drift) >= 30 ? 'bad' : 'near' };
  }
  const m = median(ds);
  if (pts.length >= 4 && Math.abs(m) >= 10 && ds.filter((d) => Math.sign(d) === Math.sign(m)).length >= 0.8 * ds.length) {
    return { text: `All ${Math.round(Math.abs(m))}¢ ${way(m)}`, cls: Math.abs(m) <= 25 ? 'near' : 'bad' };
  }
  const w = pts.reduce((a, p) => (Math.abs(p[1]) > Math.abs(a[1]) ? p : a));
  if (Math.abs(w[1]) > 25) return { text: `${names[w[0]]} ${Math.abs(w[1])}¢ ${way(w[1])}`, cls: 'bad' };
  if (typical <= 12) return { text: 'In tune', cls: 'good' };
  return { text: `±${Math.round(typical)}¢`, cls: 'near' };
}
