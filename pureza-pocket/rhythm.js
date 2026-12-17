// Rhythm: read and tap, echo what you hear, and keep the pulse when the click stops.
// Press for the start of each note and lift at its end, as with a bow.
import { h, segmented, openSheet, field, select, stepper, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import { rhythmSvg } from './notation.js';
import { audio, click, playNote, perfToCtx, heardNow, vibrateAt } from './audio.js';
import { hz } from './notes.js';
import { pickWeighted, median, mean, signed, keepAwake } from './util.js';

const S = state.rhythm;

export const METERS = {
  '4/4': { beats: 4, beatTicks: 12, top: 4, bottom: 4 },
  '3/4': { beats: 3, beatTicks: 12, top: 3, bottom: 4 },
  '6/8': { beats: 2, beatTicks: 18, top: 6, bottom: 8, compound: true },
};
const LEVELS = [[1, 'Quarters'], [2, 'Eighths'], [3, 'Dots, off-beats'], [4, 'Sixteenths'], [5, 'Dotted sixteenths'], [6, 'Triplets']];

// [level, beats, cell, weight]. Tokens: w h q e s (whole…16th), t (triplet 8th); "." dot, "r" rest, "~" tie on.
const SIMPLE = [
  [1, 1, 'q', 4], [1, 1, 'qr', 1], [1, 2, 'h', 2], [1, 4, 'w', 0.5], [1, 3, 'h.', 0.6],
  [2, 1, 'e e', 4],
  [3, 1, 'er e', 2], [3, 2, 'q. e', 3], [3, 2, 'e q e', 2], [3, 2, 'q~ e e', 1],
  [4, 1, 's s s s', 3], [4, 1, 'e s s', 2], [4, 1, 's s e', 2],
  [5, 1, 'e. s', 3], [5, 1, 's e s', 2], [5, 1, 's e.', 1], [5, 1, 'sr s e', 1],
  [6, 1, 't t t', 4], [6, 1, 'tr t t', 1], [6, 1, 't t tr', 1],
];
const COMPOUND = [
  [1, 1, 'q.', 3], [1, 1, 'q e', 4], [1, 1, 'q.r', 0.7], [1, 2, 'h.', 1],
  [2, 1, 'e e e', 4],
  [3, 1, 'e q', 2], [3, 1, 'er e e', 2],
  [4, 1, 'e. s e', 3], [4, 1, 's s e e', 2], [4, 1, 'e s s e', 1],
  [5, 1, 's s s s s s', 2], [5, 1, 'er q', 1],
];
const BASE = { w: 48, h: 24, q: 12, e: 6, s: 3, t: 4 };

function parseCell(str) {
  return str.trim().split(/\s+/).map((tok) => {
    const m = /^([whqest])(\.?)(r?)(~?)$/.exec(tok);
    const base = m[1], dot = !!m[2];
    return { base, dot, rest: !!m[3], tie: !!m[4], ticks: BASE[base] * (dot ? 1.5 : 1) };
  });
}

/** A fresh pattern of S.bars bars at S.level in S.meter. */
export function generate() {
  const m = METERS[S.meter];
  const pool = (m.compound ? COMPOUND : SIMPLE)
    .filter(([lv, , , w]) => lv <= Math.min(S.level, m.compound ? 5 : 6) && w > 0)
    .map(([lv, beats, str, w]) => ({ beats, evs: parseCell(str), w: w * (lv === S.level ? 3 : 1) }));
  const bars = [];
  let i = 0;
  for (let b = 0; b < S.bars; b++) {
    let bar;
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
    } while (bar.every((ev) => ev.rest) || (b === 0 && bar.filter((ev) => !ev.rest).length < 2 && m.beats > 2));
    for (const ev of bar) ev.i = i++;
    bars.push(bar);
  }
  return bars;
}

/** Note starts: { tick (from pattern start), ticks (held, with ties), ev, restAfter, prevRest }. */
function onsets(bars) {
  const m = METERS[S.meter];
  const barTicks = m.beats * m.beatTicks;
  const flat = bars.flatMap((bar, b) => bar.map((ev) => ({ ev, tick: b * barTicks + ev.start })));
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
      short: x.ev.base === 's' || x.ev.base === 't',
    });
  });
  return out;
}

/* ---------- the engine: schedule a plan, collect presses ---------- */

/**
 * plan: { beats: [{t, accent, sub, audible}], notes: [{t, dur}], end }
 * Calls onFrame(heardTime) each frame and onDone(taps) at the end.
 */
function perform(plan, pad, { onFrame, onDone, raw = false }) {
  const nodes = [], timers = [];
  for (const b of plan.beats) {
    if (!b.audible) continue;
    nodes.push(click(b.t, b.accent, b.sub));
    if (state.settings.haptics && !b.sub) timers.push(vibrateAt(b.t, b.accent ? 45 : 25));
  }
  for (const n of plan.notes || []) nodes.push(playNote(hz(57), n.t, Math.max(0.08, n.dur - 0.04), 0.32));
  const offset = raw ? 0 : state.settings.tapOffsetMs / 1000;
  const taps = [];
  const pd = (e) => {
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch { /* fine */ }
    taps.push({ t: perfToCtx(e.timeStamp) - offset, id: e.pointerId, up: null });
    pad.classList.add('down');
  };
  const pu = (e) => {
    const tp = [...taps].reverse().find((x) => x.id === e.pointerId && x.up == null);
    if (tp) tp.up = perfToCtx(e.timeStamp) - offset;
    pad.classList.remove('down');
  };
  pad.addEventListener('pointerdown', pd);
  pad.addEventListener('pointerup', pu);
  pad.addEventListener('pointercancel', pu);
  keepAwake(true);
  let raf = 0, done = false;
  const c = audio();
  const finish = (cancelled) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    if (cancelled) nodes.forEach((n) => n.stop());
    pad.removeEventListener('pointerdown', pd);
    pad.removeEventListener('pointerup', pu);
    pad.removeEventListener('pointercancel', pu);
    pad.classList.remove('down');
    keepAwake(false);
    onDone(cancelled ? null : taps);
  };
  const tick = () => {
    onFrame?.(heardNow());
    if (c.currentTime > plan.end + 0.45) finish(false);
    else raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return { cancel: () => finish(true) };
}

function beatsFor(t0, bars, m, spb, audible, sub) {
  const out = [];
  for (let b = 0; b < bars * m.beats; b++) {
    const t = t0 + b * spb;
    out.push({ t, accent: b % m.beats === 0, audible, beat: (b % m.beats) + 1 });
    if (sub && audible) {
      const n = m.compound ? 3 : 2;
      for (let k = 1; k < n; k++) out.push({ t: t + (k * spb) / n, sub: true, audible });
    }
  }
  return out;
}

/** Pair each expected time with the nearest press inside its window. Returns unpaired presses. */
function match(exp, taps) {
  const used = new Set();
  exp.forEach((e, j) => {
    const prev = j > 0 ? exp[j - 1].t : -Infinity, next = j < exp.length - 1 ? exp[j + 1].t : Infinity;
    const lo = Math.max(e.t - 0.25, (prev + e.t) / 2), hi = Math.min(e.t + 0.25, (e.t + next) / 2);
    let best = -1;
    taps.forEach((tp, k) => {
      if (used.has(k) || tp.t < lo || tp.t > hi) return;
      if (best < 0 || Math.abs(tp.t - e.t) < Math.abs(taps[best].t - e.t)) best = k;
    });
    if (best >= 0) { used.add(best); e.tap = taps[best]; }
  });
  return taps.filter((_, k) => !used.has(k));
}

/* ---------- screen ---------- */

let root, seg, levelSel, notationEl, resultEl, pad, padInner, ctlRow;
let bars = null;
let running = null;
let result = null; // { score, line, cls }

export function mount(el) {
  root = el;
  seg = segmented([['read', 'Read'], ['echo', 'Echo'], ['pulse', 'Pulse']], S.mode, (m) => {
    S.mode = m; save(); result = null; render();
  });
  levelSel = select(LEVELS, S.level, (v) => { S.level = +v; save(); fresh(); }, 'Level');
  const meterSel = select(Object.keys(METERS).map((k) => [k, k]), S.meter, (v) => { S.meter = v; save(); fresh(); }, 'Meter');
  const tempo = stepper(S.bpm, { min: 30, max: 200, fmt: (v) => '♩ ' + v }, (v) => { S.bpm = v; save(); });
  ctlRow = h('div', { class: 'row ctl' }, levelSel, meterSel, tempo,
    h('button', { class: 'icon', 'aria-label': 'Rhythm options', onClick: openOptions }, icon('sliders')));
  notationEl = h('div', { class: 'notation' });
  resultEl = h('div', { class: 'result' });
  padInner = h('div', { class: 'pad-inner' });
  pad = h('div', { class: 'pad' }, padInner);
  el.append(seg, ctlRow, notationEl, resultEl, pad);
  bars = generate();
  render();
}

export function hide() { running?.cancel(); }

function fresh() { bars = generate(); result = null; render(); }

function render() {
  const mode = S.mode;
  levelSel.hidden = mode === 'pulse';
  // music
  notationEl.replaceChildren();
  if (mode === 'pulse') {
    if (result?.chart) notationEl.innerHTML = result.chart;
    else notationEl.append(h('div', { class: 'empty' }, 'Tap each beat. The click drops out; keep going.'));
  } else if (mode === 'echo' && !result) {
    notationEl.append(h('div', { class: 'empty' }, 'Listen, then tap it back.'));
  } else {
    notationEl.innerHTML = rhythmSvg(bars, METERS[S.meter]);
  }
  if (mode !== 'pulse') {
    notationEl.append(h('button', { class: 'icon new', 'aria-label': 'New rhythm', onClick: fresh }, icon('refresh')));
  }
  resultEl.replaceChildren(...(result
    ? [h('span', { class: 'score ' + result.cls }, result.score + '%'), h('span', { class: 'why' }, result.line)]
    : []));
  // pad
  padInner.replaceChildren(
    running
      ? h('div', { class: 'count' })
      : h('button', { class: 'btn primary start', onClick: () => start() }, icon('play', 20), result ? 'Again' : 'Start'));
  if (running) pad.append(stopBtn());
  else pad.querySelector('.stop')?.remove();
}

const stopBtn = () => h('button', { class: 'icon stop', 'aria-label': 'Stop', onClick: (e) => { e.stopPropagation(); running?.cancel(); } }, icon('stop'));

function start() {
  const c = audio();
  const m = METERS[S.meter];
  const spb = 60 / S.bpm;
  const spt = spb / m.beatTicks;
  const barSec = m.beats * spb;
  const t0 = c.currentTime + 0.35;
  const tP = t0 + barSec;
  const plan = { beats: beatsFor(t0, 1, m, spb, true, false), notes: [], end: 0 };
  let exp = [];
  const kind = S.mode;
  if (kind === 'read' || kind === 'echo') {
    const ons = onsets(bars);
    let tU = tP;
    if (kind === 'echo') {
      plan.beats.push(...beatsFor(tP, S.bars, m, spb, true, false));
      plan.notes = ons.map((o) => ({ t: tP + o.tick * spt, dur: o.ticks * spt }));
      tU = tP + S.bars * barSec;
    }
    plan.beats.push(...beatsFor(tU, S.bars, m, spb, S.click !== 'off', S.click === 'sub'));
    exp = ons.map((o) => ({ t: tU + o.tick * spt, o, endT: tU + (o.tick + o.ticks) * spt }));
    plan.end = tU + S.bars * barSec;
    plan.userFrom = tU;
  } else {
    let t = tP;
    for (let cyc = 0; cyc < 3; cyc++) {
      for (const [n, audible] of [[2, true], [S.silent, false]]) {
        const bs = beatsFor(t, n, m, spb, audible, false);
        plan.beats.push(...bs);
        exp.push(...bs.map((b) => ({ t: b.t, silent: !audible })));
        t += n * barSec;
      }
    }
    const bs = beatsFor(t, 1, m, spb, true, false);
    plan.beats.push(...bs);
    exp.push(...bs.map((b) => ({ t: b.t, silent: false })));
    plan.end = t + barSec;
    plan.userFrom = tP;
  }

  result = null;
  running = { cancel: () => {} };
  render();
  const countEl = padInner.querySelector('.count');
  const mainBeats = plan.beats.filter((b) => !b.sub);
  let lastNow = -1;
  running = perform(plan, pad, {
    onFrame: (now) => {
      let k = -1;
      for (let j = 0; j < mainBeats.length && mainBeats[j].t <= now; j++) k = j;
      if (k !== lastNow) {
        lastNow = k;
        const b = mainBeats[k];
        const inCount = b && b.t < tP - 1e-6;
        const listening = kind === 'echo' && b && b.t < plan.userFrom - 1e-6 && !inCount;
        countEl.textContent = b ? String(b.beat) : '';
        countEl.className = 'count' + (inCount ? ' counting' : '') + (listening ? ' listening' : '') + (b && !b.audible ? ' silent' : '');
      }
      if (kind === 'read') highlight(now, exp);
    },
    onDone: (taps) => {
      running = null;
      if (taps) result = kind === 'pulse' ? judgePulse(exp, taps, spb) : judgeNotes(exp, taps, plan);
      render();
    },
  });
}

function highlight(now, exp) {
  let cur = null;
  for (const e of exp) if (e.t <= now + 0.02 && now < e.endT) cur = e.o.ev.i;
  notationEl.querySelectorAll('.ev.now').forEach((g) => { if (+g.dataset.i !== cur) g.classList.remove('now'); });
  if (cur != null) notationEl.querySelector(`.ev[data-i="${cur}"]`)?.classList.add('now');
}

/* ---------- judging ---------- */

const ms = (s) => Math.round(s * 1000);
const r10 = (x) => Math.round(x / 10) * 10;

function judgeNotes(exp, allTaps, plan) {
  const taps = allTaps.filter((tp) => tp.t > plan.userFrom - 0.3 && tp.t < plan.end + 0.3);
  const extras = match(exp, taps).length;
  for (const ev of bars.flat()) { ev.cls = ''; ev.label = ''; }
  const offs = [];
  let points = 0;
  for (const e of exp) {
    const ev = e.o.ev;
    if (!e.tap) { ev.cls = 'miss'; ev.label = '×'; continue; }
    e.off = ms(e.tap.t - e.t);
    offs.push(e.off);
    const a = Math.abs(e.off);
    ev.cls = a <= 35 ? 'good' : a <= 70 ? 'near' : 'bad';
    if (a >= 30) ev.label = signed(r10(e.off));
    points += Math.max(0, 1 - a / 120);
    if (e.o.restAfter && e.tap.up != null) e.rel = ms(e.tap.up - e.endT);
  }
  const score = Math.max(0, Math.round((100 * (points - extras * 0.5)) / exp.length));
  const missed = exp.filter((e) => !e.tap).length;
  const line = insight(exp, offs, missed, extras);
  pushRecent(S.recent[S.mode], score);
  save();
  return { score, line, cls: score >= 85 ? 'good' : score >= 60 ? 'near' : 'bad' };
}

/** The one thing to fix, said plainly. */
function insight(exp, offs, missed, extras) {
  const hit = exp.filter((e) => e.off != null);
  const groups = [
    ['Entries after rests', hit.filter((e) => e.o.prevRest)],
    ['Off-beats', hit.filter((e) => e.o.offBeat && !e.o.prevRest)],
    ['Short notes', hit.filter((e) => e.o.short && !e.o.offBeat)],
    ['Downbeats', hit.filter((e) => !e.o.offBeat && !e.o.prevRest)],
  ];
  const cands = [];
  for (const [name, es] of groups) {
    if (es.length < 2) continue;
    const m = mean(es.map((e) => e.off));
    if (Math.abs(m) >= 35) cands.push([Math.abs(m), `${name} ${m > 0 ? 'late' : 'early'} by ${r10(Math.abs(m))} ms`]);
  }
  const rels = exp.filter((e) => e.rel != null).map((e) => e.rel);
  if (rels.length >= 2) {
    const m = median(rels);
    if (m > 90) cands.push([m * 0.6, `Held into the rests by ${r10(m)} ms`]);
    if (m < -120) cands.push([-m * 0.6, `Lifted ${r10(-m)} ms early before rests`]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  const parts = [];
  if (missed) parts.push(`${missed} missed`);
  if (extras) parts.push(`${extras} extra`);
  if (cands.length) parts.unshift(cands[0][1]);
  else if (offs.length >= 3) {
    const m = mean(offs);
    const sd = Math.sqrt(mean(offs.map((o) => (o - m) ** 2)));
    if (Math.abs(m) >= 25) parts.unshift(m < 0 ? `Rushing by ${r10(-m)} ms` : `Dragging by ${r10(m)} ms`);
    else if (sd > 40) parts.unshift(`Uneven: ±${r10(sd)} ms`);
    else parts.unshift('Steady');
  }
  return parts.join(' · ');
}

function judgePulse(exp, taps, spb) {
  match(exp, taps.filter((tp) => tp.t > exp[0].t - 0.4));
  // Each silent stretch: the tempo held and where it ended up.
  const spans = [];
  let cur = null;
  exp.forEach((e, k) => {
    if (e.silent) { if (!cur) spans.push((cur = { from: k, es: [] })); cur.es.push(e); } else cur = null;
  });
  const bpms = [], ends = [];
  for (const sp of spans) {
    const pts = sp.es.map((e, k) => [k, e.tap?.t]).filter(([, t]) => t != null);
    if (pts.length >= 3) {
      const mx = mean(pts.map((p) => p[0])), my = mean(pts.map((p) => p[1]));
      const slope = pts.reduce((a, [x, y]) => a + (x - mx) * (y - my), 0) / pts.reduce((a, [x]) => a + (x - mx) ** 2, 0);
      if (slope > 0) bpms.push(60 / slope);
    }
    const last = sp.es[sp.es.length - 1];
    if (last.tap) ends.push(ms(last.tap.t - last.t));
  }
  const silentOffs = exp.filter((e) => e.silent && e.tap).map((e) => ms(e.tap.t - e.t));
  const nSilent = exp.filter((e) => e.silent).length;
  const score = Math.round((100 * silentOffs.reduce((a, o) => a + Math.max(0, 1 - Math.abs(o) / 200), 0)) / nSilent);
  const parts = [];
  if (bpms.length) {
    const b = Math.round(mean(bpms));
    const target = Math.round(60 / spb);
    parts.push(b === target ? `Held ${b} bpm` : `Silent bars at ${b} bpm (${signed(b - target)})`);
  }
  if (ends.length) {
    const e = Math.round(mean(ends) / 10) * 10;
    if (Math.abs(e) >= 40) parts.push(`came back ${Math.abs(e)} ms ${e < 0 ? 'early' : 'late'}`);
  }
  const missed = nSilent - silentOffs.length;
  if (missed) parts.push(`${missed} missed`);
  pushRecent(S.recent.pulse, score);
  save();
  return { score, line: parts.join(' · ') || 'Steady', cls: score >= 80 ? 'good' : score >= 55 ? 'near' : 'bad', chart: pulseChart(exp) };
}

function pulseChart(exp) {
  const W = 360, H = 120, mid = H / 2, span = 200; // ±200 ms
  const x = (k) => 8 + (k / Math.max(1, exp.length - 1)) * (W - 16);
  const y = (o) => mid - (Math.max(-span, Math.min(span, o)) / span) * (H / 2 - 10); // late is up
  let out = '';
  let k0 = null;
  exp.forEach((e, k) => {
    if (e.silent && k0 == null) k0 = k;
    if ((!e.silent || k === exp.length - 1) && k0 != null) {
      const k1 = e.silent ? k : k - 1;
      out += `<rect class="silent-span" x="${x(k0) - 4}" y="4" width="${x(k1) - x(k0) + 8}" height="${H - 8}" rx="4"/>`;
      k0 = null;
    }
  });
  out += `<line class="zero" x1="4" x2="${W - 4}" y1="${mid}" y2="${mid}"/>`;
  out += `<text class="axis" x="6" y="14">late</text><text class="axis" x="6" y="${H - 6}">early</text>`;
  const pts = exp.map((e, k) => (e.tap ? [x(k), y(ms(e.tap.t - e.t))] : null));
  let path = '';
  pts.forEach((p, k) => { if (p) path += (path && pts[k - 1] ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); });
  out += `<path class="drift" d="${path}"/>`;
  for (const p of pts) if (p) out += `<circle class="dot" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6"/>`;
  return `<svg class="pulse-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Timing of each beat">${out}</svg>`;
}

/* ---------- options and calibration ---------- */

function openOptions() {
  const body = h('div', {},
    field('Click', segmented([['beats', 'Beats'], ['sub', 'Subdivide'], ['off', 'Off']], S.click, (v) => { S.click = v; save(); }, 'small')),
    field('Bars', segmented([[1, '1'], [2, '2'], [4, '4']], S.bars, (v) => { S.bars = v; save(); fresh(); }, 'small')),
    field('Pulse: silent bars', segmented([[1, '1'], [2, '2'], [4, '4']], S.silent, (v) => { S.silent = v; save(); }, 'small')),
  );
  openSheet('Rhythm', body);
}

/**
 * Tap along with 16 clicks; the median lag becomes the tap offset.
 * Renders into `host`; calls back with the new offset in ms, or null.
 */
export function calibrate(host, onDone) {
  const padEl = h('div', { class: 'pad cal' }, h('div', { class: 'pad-inner' }, h('div', { class: 'count counting' }, 'Tap with the clicks')));
  host.replaceChildren(padEl);
  const c = audio();
  const m = METERS['4/4'];
  const spb = 60 / 80;
  const t0 = c.currentTime + 0.4;
  const beats = beatsFor(t0, 5, m, spb, true, false);
  const exp = beats.slice(4).map((b) => ({ t: b.t }));
  const countEl = padEl.querySelector('.count');
  perform({ beats, end: beats[beats.length - 1].t + spb / 2 }, padEl, {
    raw: true,
    onFrame: (now) => {
      const k = beats.filter((b) => b.t <= now).length;
      if (k) countEl.textContent = k <= 4 ? String(k) : '•'.repeat(((k - 1) % 4) + 1);
    },
    onDone: (taps) => {
      if (!taps) return onDone(null);
      match(exp, taps.map((t) => ({ ...t })));
      const lags = exp.slice(2).filter((e) => e.tap).map((e) => ms(e.tap.t - e.t));
      onDone(lags.length >= 8 ? Math.round(median(lags)) : null);
    },
  });
}
