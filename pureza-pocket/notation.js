// Small SVG engravers: one note on a staff, and a rhythm on a one-line staff.
import { GLYPHS } from './glyphs.js';
import { nameOf } from './notes.js';

const SP = 10; // staff space in SVG units
const K = SP / 250; // font units -> SVG units

const f1 = (n) => +n.toFixed(2);
function g(name, x, y, cls = '', scale = 1) {
  const k = +(K * scale).toFixed(5);
  return `<path class="${cls}" d="${GLYPHS[name].d}" transform="translate(${f1(x)} ${f1(y)}) scale(${k} ${-k})"/>`;
}
const gw = (name, scale = 1) => GLYPHS[name].w * K * scale;

// bottom: step of the bottom line; origin: step where the clef glyph sits.
export const CLEFS = {
  bass: { glyph: 'fClef', bottom: 18, origin: 24 }, // G2 … F3 line
  tenor: { glyph: 'cClef', bottom: 22, origin: 28 }, // D3 … C4 on the 4th line
  treble: { glyph: 'gClef', bottom: 30, origin: 32 }, // E4 … G4 line
};

/** Up to three ledger lines either side. */
export const fitsClef = (step, clef) => step >= CLEFS[clef].bottom - 6 && step <= CLEFS[clef].bottom + 14;

/** A whole note on a five-line staff. */
export function noteSvg(sp, clef) {
  const W = 104, H = 12 * SP, top = 4 * SP, bottomY = top + 4 * SP;
  const c = CLEFS[clef];
  const y = (s) => bottomY - ((s - c.bottom) * SP) / 2;
  let out = '';
  for (let i = 0; i < 5; i++) out += `<line class="sl" x1="1" x2="${W - 1}" y1="${top + i * SP}" y2="${top + i * SP}"/>`;
  out += g(c.glyph, 5, y(c.origin));
  const nx = 66, hw = gw('noteheadWhole');
  const ledger = (s) => { out += `<line class="sl" x1="${nx - 5}" x2="${f1(nx + hw + 5)}" y1="${y(s)}" y2="${y(s)}"/>`; };
  for (let s = c.bottom - 2; s >= sp.step; s -= 2) ledger(s);
  for (let s = c.bottom + 10; s <= sp.step; s += 2) ledger(s);
  if (sp.acc) {
    const an = sp.acc < 0 ? 'accFlat' : 'accSharp';
    out += g(an, nx - gw(an) - 4, y(sp.step));
  }
  out += g('noteheadWhole', nx, y(sp.step));
  return `<svg class="staff" viewBox="0 0 ${W} ${H}" role="img" aria-label="${nameOf(sp)}">${out}</svg>`;
}

const HEAD = { w: 'noteheadWhole', h: 'noteheadHalf' };
const REST = { w: 'restWhole', h: 'restHalf', q: 'restQuarter', e: 'rest8th', t: 'rest8th', s: 'rest16th' };
const beamLevel = (ev) => (ev.base === 's' ? 2 : 1);
const beamable = (ev) => !ev.rest && (ev.base === 'e' || ev.base === 's' || ev.base === 't');

/**
 * A rhythm on a one-line staff.
 * bars: arrays of events { base: w|h|q|e|s|t, dot, rest, tie, ticks, start, i, cls?, label? }
 * meter: { top, bottom, beatTicks }.
 */
export function rhythmSvg(bars, meter) {
  const W = 360;
  const dense = bars.some((b) => b.length > 8);
  const perRow = dense || bars.length === 1 ? 1 : 2;
  const rows = Math.ceil(bars.length / perRow);
  const rowH = 72, lead = 26;
  const H = rows * rowH + 2;
  let out = '';

  for (let r = 0; r < rows; r++) {
    const y = 46 + r * rowH;
    const left = r === 0 ? lead : 6;
    out += `<line class="sl" x1="${left - 4}" x2="${W - 2}" y1="${y}" y2="${y}"/>`;
    if (r === 0) {
      out += g('timeSig' + meter.top, 4, y - SP) + g('timeSig' + meter.bottom, 4, y + SP);
    }
    const barW = (W - 2 - left) / perRow;
    for (let bi = 0; bi < perRow; bi++) {
      const bar = bars[r * perRow + bi];
      if (!bar) break;
      const x0 = left + bi * barW;
      out += engraveBar(bar, x0 + 8, barW - 16, y, meter);
      const bx = x0 + barW;
      const last = r * perRow + bi === bars.length - 1;
      out += `<line class="bar" x1="${f1(bx - (last ? 4 : 0))}" x2="${f1(bx - (last ? 4 : 0))}" y1="${y - 2 * SP}" y2="${y + 2 * SP}"/>`;
      if (last) out += `<rect class="bar-thick" x="${f1(bx - 2)}" y="${y - 2 * SP}" width="2.5" height="${4 * SP}"/>`;
    }
  }
  return `<svg class="rhythm" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rhythm">${out}</svg>`;
}

function engraveBar(bar, x0, width, y, meter) {
  const wt = (ev) => 1 + ev.ticks / 12;
  const total = bar.reduce((a, ev) => a + wt(ev), 0);
  let acc = 0;
  const xs = bar.map((ev) => { const x = x0 + (acc / total) * width; acc += wt(ev); return x; });
  const stemTop = y - 3.4 * SP;
  let out = '';

  // Beam groups: beamable notes in the same beat, broken by rests.
  const groups = [];
  let cur = null;
  bar.forEach((ev, k) => {
    const beat = Math.floor(ev.start / meter.beatTicks);
    if (beamable(ev) && cur && cur.beat === beat && cur.last === k - 1) { cur.ks.push(k); cur.last = k; }
    else if (beamable(ev)) { cur = { beat, ks: [k], last: k }; groups.push(cur); }
    else cur = null;
  });
  const inBeam = new Set(groups.filter((gr) => gr.ks.length > 1).flatMap((gr) => gr.ks));
  const stemX = (k) => xs[k] + gw(bar[k].base === 'h' ? 'noteheadHalf' : 'noteheadBlack') - 0.6;

  bar.forEach((ev, k) => {
    const x = xs[k];
    let s = `<g class="ev ${ev.cls || ''}" data-i="${ev.i}">`;
    if (ev.rest) {
      const ry = ev.base === 'w' ? y - SP : y;
      s += g(REST[ev.base], x, ry, 'rest');
      if (ev.dot) s += g('augDot', x + gw(REST[ev.base]) + 3, y - SP / 2);
    } else {
      const head = HEAD[ev.base] || 'noteheadBlack';
      s += g(head, x, y, 'nh');
      if (ev.base !== 'w') {
        const sx = stemX(k);
        s += `<line class="stem" x1="${f1(sx)}" x2="${f1(sx)}" y1="${y - 1}" y2="${f1(stemTop)}"/>`;
        if (!inBeam.has(k) && (ev.base === 'e' || ev.base === 't')) s += g('flag8thUp', sx - 0.6, stemTop, 'flag');
        if (!inBeam.has(k) && ev.base === 's') s += g('flag16thUp', sx - 0.6, stemTop, 'flag');
      }
      if (ev.dot) s += g('augDot', x + gw(head) + 3, y - SP / 2);
      if (ev.tie && bar[k + 1]) {
        const a = x + gw(head) * 0.75, b = xs[k + 1] + gw(head) * 0.25;
        s += `<path class="tie" d="M${f1(a)} ${y + 5} Q${f1((a + b) / 2)} ${y + 13} ${f1(b)} ${y + 5}"/>`;
      }
    }
    if (ev.label) s += `<text class="lbl" x="${f1(x + 5)}" y="${y + 25}" text-anchor="middle">${ev.label}</text>`;
    out += s + '</g>';
  });

  // Beams
  for (const gr of groups) {
    if (gr.ks.length < 2) continue;
    const a = stemX(gr.ks[0]), b = stemX(gr.ks[gr.ks.length - 1]);
    out += `<rect class="beam" x="${f1(a - 0.6)}" y="${f1(stemTop)}" width="${f1(b - a + 1.2)}" height="5"/>`;
    gr.ks.forEach((k, j) => {
      if (beamLevel(bar[k]) < 2) return;
      const next = gr.ks[j + 1], prev = gr.ks[j - 1];
      const y2 = stemTop + 7.5;
      if (next !== undefined && beamLevel(bar[next]) === 2) {
        out += `<rect class="beam" x="${f1(stemX(k) - 0.6)}" y="${f1(y2)}" width="${f1(stemX(next) - stemX(k) + 1.2)}" height="5"/>`;
      } else if (!(prev !== undefined && beamLevel(bar[prev]) === 2)) {
        const toLeft = next === undefined;
        const len = 7;
        const sx = stemX(k);
        out += `<rect class="beam" x="${f1(toLeft ? sx - len : sx - 0.6)}" y="${f1(y2)}" width="${len + 0.6}" height="5"/>`;
      }
    });
  }

  // Triplet numbers over each beat that holds triplets
  const tripBeats = new Map();
  bar.forEach((ev, k) => {
    if (ev.base !== 't') return;
    const beat = Math.floor(ev.start / meter.beatTicks);
    const e = tripBeats.get(beat) || { lo: Infinity, hi: -Infinity };
    e.lo = Math.min(e.lo, xs[k]); e.hi = Math.max(e.hi, stemX(k));
    tripBeats.set(beat, e);
  });
  for (const { lo, hi } of tripBeats.values()) {
    out += g('tuplet3', (lo + hi) / 2 - gw('tuplet3', 0.8) / 2 + 2, stemTop - 4, 'tup', 0.8);
  }
  return out;
}
