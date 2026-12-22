// Timing: pairing taps with what was expected, and what they show.
// Times go in as seconds on one clock; results are in ms, late positive.
import { median, mean, signed, credit } from './util.js';

/** The same bands as Pureza's strict setting: a tap is a cleaner start than a bowed note. */
export const GOOD_MS = 40;
export const OK_MS = 80;

const ms = (s) => Math.round(s * 1000);
const r10 = (x) => Math.round(x / 10) * 10;
const way = (x) => (x > 0 ? 'late' : 'early');
const spread = (xs, m = median(xs)) => 1.48 * median(xs.map((x) => Math.abs(x - m)));

/** Give each expected time { t } the nearest tap { t } on its side of the midpoints. Returns the taps left over. */
export function match(exp, taps, reach = 0.25) {
  const used = new Set();
  exp.forEach((e, j) => {
    const prev = j > 0 ? exp[j - 1].t : -Infinity, next = j < exp.length - 1 ? exp[j + 1].t : Infinity;
    const lo = Math.max(e.t - reach, (prev + e.t) / 2), hi = Math.min(e.t + reach, (e.t + next) / 2);
    let best = null;
    for (const tp of taps) {
      if (used.has(tp) || tp.t < lo || tp.t > hi) continue;
      if (!best || Math.abs(tp.t - e.t) < Math.abs(best.t - e.t)) best = tp;
    }
    if (best) { used.add(best); e.tap = best; }
  });
  return taps.filter((tp) => !used.has(tp));
}

/**
 * exp: [{ t, endT, o }] with o from onsets(); taps: [{ t, up }]; end: when the pattern is over.
 * Returns { marks: [{ cls, label }], score, line, shift } — shift: everything late (or early) by this much.
 */
export function judgeNotes(exp, taps, end = Infinity) {
  const extras = match(exp, taps).filter((tp) => tp.t < end - 0.06).length; // landing on the next downbeat is no fault
  let points = 0;
  const marks = exp.map((e) => {
    if (!e.tap) return { cls: 'miss', label: '×' };
    e.off = ms(e.tap.t - e.t);
    points += credit(e.off, GOOD_MS, OK_MS);
    const a = Math.abs(e.off);
    return { cls: a <= GOOD_MS ? 'good' : a <= OK_MS ? 'near' : 'bad', label: a > GOOD_MS ? signed(r10(e.off)) : '' };
  });
  return { marks, score: Math.max(0, Math.round((100 * (points - extras * 0.5)) / exp.length)), ...insight(exp, extras) };
}

const KINDS = [
  ['Entries after rests', (o) => o.prevRest],
  ['Triplets', (o) => o.ev.base === 't' && !o.prevRest],
  ['Sixteenths', (o) => o.ev.base === 's' && !o.prevRest],
  ['Off-beats', (o) => o.offBeat && !o.prevRest && o.ev.base !== 's' && o.ev.base !== 't'],
];

/** The one thing to fix, said plainly. */
function insight(exp, extras) {
  const hit = exp.filter((e) => e.off != null);
  const missed = exp.length - hit.length;
  const offs = hit.map((e) => e.off);
  let main = null, shift = 0;
  if (hit.length >= 3) {
    const mid = median(offs);
    // One kind of note that is off while the others aren't
    const kinds = [];
    for (const [name, is] of KINDS) {
      const those = hit.filter((e) => is(e.o)).map((e) => e.off), rest = hit.filter((e) => !is(e.o)).map((e) => e.off);
      if (those.length < 2 || !rest.length) continue;
      const m = mean(those);
      if (Math.abs(m) >= GOOD_MS && Math.abs(m - mean(rest)) >= 30) kinds.push([Math.abs(m), `${name} ${r10(Math.abs(m))} ms ${way(m)}`]);
    }
    kinds.sort((a, b) => b[0] - a[0]);
    // Notes held on into rests; only from someone who is holding notes, not just tapping
    const held = hit.filter((e) => e.tap.up != null && e.endT - e.t >= 0.35);
    const holds = held.length && median(held.map((e) => (e.tap.up - e.tap.t) / (e.endT - e.t))) > 0.6;
    const rels = holds ? hit.filter((e) => e.o.restAfter && e.tap.up != null).map((e) => ms(e.tap.up - e.endT)) : [];
    const over = rels.length >= 2 ? median(rels) : 0;
    // The whole thing drifting ahead or behind
    let creep = 0;
    if (hit.length >= 6) {
      const x = hit.map((e) => e.t), mx = mean(x), my = mean(offs);
      const sxx = x.reduce((a, v) => a + (v - mx) ** 2, 0);
      const slope = x.reduce((a, v, i) => a + (v - mx) * (offs[i] - my), 0) / sxx;
      const all = offs.reduce((a, y) => a + (y - my) ** 2, 0);
      const left = offs.reduce((a, y, i) => a + (y - my - slope * (x[i] - mx)) ** 2, 0);
      if (all > 0 && 1 - left / all >= 0.6) creep = slope * (x[x.length - 1] - x[0]);
    }
    if (kinds.length) main = kinds[0][1];
    else if (Math.abs(creep) >= 70) main = creep < 0 ? 'Speeding up' : 'Slowing down';
    else if (Math.abs(mid) >= GOOD_MS && offs.filter((o) => o / mid >= 0.5).length >= 0.9 * offs.length) {
      main = `All ${r10(Math.abs(mid))} ms ${way(mid)}`;
      shift = mid;
    } else if (over > 90) main = `Held ${r10(over)} ms into the rests`;
    else if (spread(offs) > 35) main = 'Uneven';
    else if (!missed && !extras) main = 'Steady';
  }
  return { line: [main, missed && `${missed} missed`, extras && `${extras} extra`].filter(Boolean).join(' · '), shift };
}

/**
 * Keeping the beat when the click stops. exp: [{ t, silent }] beat by beat; spb: seconds per beat.
 * Measured against the player's own taps on the audible beats, so the phone's lag doesn't matter.
 * Returns { score, line, points: [{ silent, off | null }] }.
 */
export function judgePulse(exp, taps, spb) {
  // Look for each beat where the last ones say it will come, so a drift can be followed past half a beat;
  // on the click, also where the player usually is, since they jump back to it.
  const used = new Set(), reach = Math.min(0.3, 0.45 * spb), onClick = [];
  const near = (want) => {
    let best = null;
    for (const tp of taps) if (!used.has(tp) && Math.abs(tp.t - want) < reach && (!best || Math.abs(tp.t - want) < Math.abs(best.t - want))) best = tp;
    return best;
  };
  let ahead = 0;
  for (const e of exp) {
    const usual = onClick.length ? median(onClick) : 0;
    const best = (!e.silent && Math.abs(ahead - usual) > reach / 2 && near(e.t + usual)) || near(e.t + ahead);
    if (!best) { if (!e.silent) ahead = usual; continue; }
    used.add(best);
    ahead = best.t - e.t;
    e.off = ms(ahead);
    if (!e.silent) onClick.push(ahead);
  }
  const heard = exp.filter((e, k) => !e.silent && e.off != null && !exp[k - 1]?.silent && !exp[k - 2]?.silent); // settled on the click
  const home = heard.length ? median(heard.map((e) => e.off)) : 0;

  const spans = [];
  exp.forEach((e, k) => { if (e.silent) { if (!exp[k - 1]?.silent) spans.push([]); spans[spans.length - 1].push(e); } });
  const silent = spans.flat(), bpms = [], ends = [];
  let points = 0, missed = 0;
  for (const e of silent) if (e.off == null) missed++; else points += credit(e.off - home, GOOD_MS, OK_MS);
  for (const sp of spans) {
    const pts = sp.map((e, k) => [k, e.off]).filter(([, o]) => o != null);
    if (pts.length >= 3) {
      const mx = mean(pts.map((p) => p[0])), my = mean(pts.map((p) => p[1]));
      const slope = pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0) / pts.reduce((a, [x]) => a + (x - mx) ** 2, 0);
      bpms.push(60 / (spb + slope / 1000));
    }
    const last = sp[sp.length - 1];
    if (last.off != null) ends.push(last.off - home);
  }
  const parts = [];
  if (bpms.length) {
    const target = Math.round(60 / spb), b = mean(bpms), d = Math.round(b) - target;
    parts.push(d === 0 ? `Held ${target} bpm` : `${Math.round(b)} bpm in silence (${signed(d)})`);
  }
  const end = ends.length ? mean(ends) : 0;
  if (Math.abs(end) >= GOOD_MS) parts.push(`back ${r10(Math.abs(end))} ms ${way(end)}`);
  if (missed) parts.push(`${missed} missed`);
  return {
    score: Math.round((100 * points) / silent.length),
    line: parts.join(' · '),
    points: exp.map((e) => ({ silent: !!e.silent, off: e.off == null ? null : e.off - home })),
  };
}

/**
 * The steady lag between clicks and taps: the phone's delays plus the player's habit.
 * Finds lags of up to most of a beat (wireless headphones). taps and clicks: seconds; period: between clicks.
 * Returns { ms, spread } or null when the taps are too few or too unsteady to trust.
 */
export function steadyLag(taps, clicks, period) {
  const xs = taps.filter((t) => t > clicks[0] - 0.2 * period && t < clicks[clicks.length - 1] + period).map((t) => t - clicks[0]);
  if (xs.length < 8) return null;
  const angle = xs.map((x) => (2 * Math.PI * x) / period);
  const c = mean(angle.map(Math.cos)), s = mean(angle.map(Math.sin));
  if (Math.hypot(c, s) < 0.75) return null;
  let center = (Math.atan2(s, c) / (2 * Math.PI)) * period;
  if (center < -0.2 * period) center += period; // people tap a little early at most; more than that is a long lag
  const devs = xs.map((x) => { const d = x - center; return d - period * Math.round(d / period); });
  const m = median(devs), sd = spread(devs, m);
  return sd > 0.05 ? null : { ms: ms(center + m), spread: ms(sd) };
}
