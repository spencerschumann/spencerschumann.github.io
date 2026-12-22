// Rhythm patterns: small cells put together into bars, from quarters to triplets.
import { pickWeighted } from './util.js';

export const METERS = {
  '4/4': { beats: 4, beatTicks: 12, top: 4, bottom: 4, beatName: '♩' },
  '3/4': { beats: 3, beatTicks: 12, top: 3, bottom: 4, beatName: '♩' },
  '6/8': { beats: 2, beatTicks: 18, top: 6, bottom: 8, beatName: '♩.', compound: true },
};
export const LEVELS = [[1, 'Quarters'], [2, 'Eighths'], [3, 'Rests, entries'], [4, 'Dots, off-beats'], [5, 'Sixteenths'], [6, 'Dotted sixteenths'], [7, 'Triplets']];

// [level, beats, cell, weight]. Tokens: w h q e s (whole … 16th), t (triplet 8th); "." dot, "r" rest, "~" tie on.
const SIMPLE = [
  [1, 1, 'q', 4], [1, 1, 'qr', 0.6], [1, 2, 'h', 2], [1, 4, 'w', 0.5], [1, 3, 'h.', 0.6],
  [2, 1, 'e e', 4],
  [3, 1, 'qr', 3], [3, 1, 'er e', 4], [3, 1, 'e er', 1], [3, 2, 'hr', 2],
  [4, 2, 'q. e', 3], [4, 2, 'e q e', 2], [4, 2, 'q~ e e', 1],
  [5, 1, 's s s s', 3], [5, 1, 'e s s', 2], [5, 1, 's s e', 2],
  [6, 1, 'e. s', 3], [6, 1, 's e s', 2], [6, 1, 's e.', 1], [6, 1, 'sr s e', 1],
  [7, 1, 't t t', 4], [7, 1, 'tr t t', 1], [7, 1, 't t tr', 1],
];
const COMPOUND = [
  [1, 1, 'q.', 3], [1, 1, 'q e', 4], [1, 2, 'h.', 1],
  [2, 1, 'e e e', 4],
  [3, 1, 'q.r', 2], [3, 1, 'er e e', 3], [3, 1, 'qr e', 3],
  [4, 1, 'e q', 3],
  [5, 1, 'e e s s', 2], [5, 1, 's s e e', 2], [5, 1, 'e s s e', 1], [5, 1, 's s s s s s', 1],
  [6, 1, 'e. s e', 4],
];
const BASE = { w: 48, h: 24, q: 12, e: 6, s: 3, t: 4 };

function parseCell(str) {
  return str.split(' ').map((tok) => {
    const [, base, dot, rest, tie] = /^([whqest])(\.?)(r?)(~?)$/.exec(tok);
    return { base, dot: !!dot, rest: !!rest, tie: !!tie, ticks: BASE[base] * (dot ? 1.5 : 1) };
  });
}

/** The same note over and over. */
const dull = (bar) => bar.length > 2 && bar.every((ev) => ev.base === bar[0].base && !ev.rest && !ev.dot);

/** A fresh pattern: bars of events { base, dot, rest, tie, ticks, start, i }. */
export function generate({ level, meter, bars: count }) {
  const m = METERS[meter];
  const top = Math.min(level, m.compound ? 6 : 7);
  const pool = (m.compound ? COMPOUND : SIMPLE)
    .filter(([lv, beats]) => lv <= top && (beats < 4 || top === 1))
    .map(([lv, beats, str, w]) => ({ beats, evs: parseCell(str), w: w * (lv === top ? 3 : 1) }));
  const bars = [];
  let i = 0;
  for (let b = 0; b < count; b++) {
    let bar;
    if (level === 3 && b > 0 && b < count - 1 && Math.random() < 0.3) {
      bar = [{ base: 'w', rest: true, full: true, ticks: m.beats * m.beatTicks, start: 0 }]; // a whole bar to count through
    } else {
      do {
        bar = [];
        let pos = 0, prevRest = false;
        while (pos < m.beats) {
          const fits = (c) => c.beats <= m.beats - pos && (c.beats !== 2 || m.beats !== 4 || pos % 2 === 0) && (c.beats !== 3 || m.beats === 3);
          let ok = pool.filter((c) => fits(c) && !(prevRest && c.evs[0].rest));
          if (!ok.length) ok = pool.filter((c) => fits(c) && !c.evs[0].rest);
          const c = pickWeighted(ok, (x) => x.w);
          let t = pos * m.beatTicks;
          for (const ev of c.evs) { bar.push({ ...ev, start: t }); t += ev.ticks; }
          prevRest = c.evs[c.evs.length - 1].rest;
          pos += c.beats;
        }
      } while (dull(bar) || bar.every((ev) => ev.rest) || (b === 0 && m.beats > 2 && bar.filter((ev) => !ev.rest).length < 2));
    }
    for (const ev of bar) ev.i = i++;
    bars.push(bar);
  }
  return bars;
}

/** Where notes start: { ev, tick (from the pattern's start), ticks (held, with ties), restAfter, prevRest, offBeat }. */
export function onsets(bars, meter) {
  const m = METERS[meter];
  const flat = bars.flatMap((bar, b) => bar.map((ev) => ({ ev, tick: b * m.beats * m.beatTicks + ev.start })));
  const out = [];
  flat.forEach((x, k) => {
    if (x.ev.rest || (k > 0 && flat[k - 1].ev.tie)) return;
    let ticks = x.ev.ticks, j = k;
    while (flat[j].ev.tie && flat[j + 1]) { j++; ticks += flat[j].ev.ticks; }
    out.push({
      ev: x.ev, tick: x.tick, ticks,
      restAfter: !flat[j + 1] || flat[j + 1].ev.rest,
      prevRest: k > 0 && flat[k - 1].ev.rest,
      offBeat: x.ev.start % m.beatTicks !== 0,
    });
  });
  return out;
}
