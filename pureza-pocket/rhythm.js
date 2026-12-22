// Rhythm: read and tap, echo what you hear, and keep the beat when the click stops.
// Press for the start of each note and lift at its end, as with a bow.
import { h, segmented, openSheet, field, select, stepper, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import { rhythmSvg } from './notation.js';
import { METERS, LEVELS, generate, onsets } from './patterns.js';
import { judgeNotes, judgePulse, steadyLag } from './timing.js';
import { ready, click, playNote, perfToCtx, heardNow, vibrateAt } from './audio.js';
import { hz } from './notes.js';
import { keepAwake, noGestures } from './util.js';

const S = state.rhythm;

/* ---------- the engine: sound a plan, collect taps ---------- */

/**
 * Once sound is on, `makePlan(t0)` gives the plan with its first beat at audio time t0:
 * { beats: [{ t, accent, sub, audible }], notes: [{ t, dur }], end }.
 * Calls onFrame(audio time being heard) every frame and onDone(taps) at the end, or onDone(null, byPlayer) if stopped.
 * Taps are { t, up } with the phone's lag taken off, unless `raw`. Returns { cancel }.
 */
function perform(makePlan, pad, { onFrame, onDone, raw = false }) {
  const taps = [], nodes = [], lag = raw ? 0 : (state.settings.tap?.ms ?? 0) / 1000;
  let done = false, raf = 0, buzzTimer = 0;
  const press = (e) => {
    if (e.target.closest('.stop')) return;
    e.preventDefault();
    taps.push({ t: perfToCtx(e.timeStamp) - lag, id: e.pointerId, up: null });
    pad.classList.add('down');
  };
  const lift = (e) => {
    const tp = taps.findLast((x) => x.id === e.pointerId && x.up == null);
    if (tp) tp.up = perfToCtx(e.timeStamp) - lag;
    if (!taps.some((x) => x.up == null)) pad.classList.remove('down');
  };
  const finish = (stopped, byPlayer) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(buzzTimer);
    if (stopped) nodes.forEach((n) => n.stop());
    pad.removeEventListener('pointerdown', press);
    window.removeEventListener('pointerup', lift);
    window.removeEventListener('pointercancel', lift);
    pad.classList.remove('down');
    keepAwake(false);
    onDone(stopped ? null : taps, byPlayer);
  };
  keepAwake(true);
  ready().then((c) => {
    if (done) return;
    const plan = makePlan(c.currentTime + 0.35);
    for (const b of plan.beats) if (b.audible) nodes.push(click(b.t, b.accent, b.sub));
    for (const n of plan.notes || []) nodes.push(playNote(hz(57), n.t, Math.max(0.08, n.dur - 0.05), 0.26));
    const buzz = state.settings.haptics && !raw ? plan.beats.filter((b) => b.audible && !b.sub) : [];
    pad.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', lift);
    window.addEventListener('pointercancel', lift);
    const tick = () => {
      const now = heardNow();
      while (buzz.length && buzz[0].t - now < 0.1) { const b = buzz.shift(); buzzTimer = vibrateAt(b.t, b.accent ? 45 : 25); }
      onFrame(now);
      if (now > plan.end + 0.35 + Math.max(0, lag)) finish(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  return { cancel: (byPlayer = false) => finish(true, byPlayer) };
}

function beatsFor(t0, bars, m, spb, audible, sub = false) {
  const out = [], n = m.compound ? 3 : 2;
  for (let b = 0; b < bars * m.beats; b++) {
    const t = t0 + b * spb;
    out.push({ t, accent: b % m.beats === 0, audible, beat: (b % m.beats) + 1 });
    if (sub && audible) for (let k = 1; k < n; k++) out.push({ t: t + (k * spb) / n, sub: true, audible });
  }
  return out;
}

/* ---------- screen ---------- */

let levelSel, tempoEl, notationEl, resultEl, pad, padIn;
let bars = null; // the pattern
let running = null;
let result = null; // { score, line, cls, shift, points? }
let note = ''; // a word about the phone's lag, in the result's place

export function mount(el) {
  const seg = segmented([['read', 'Read'], ['echo', 'Echo'], ['pulse', 'Pulse']], S.mode, (m) => {
    running?.cancel();
    S.mode = m; save(); result = null; note = ''; render();
  });
  levelSel = select(LEVELS, S.level, (v) => { S.level = +v; save(); fresh(); }, 'Level');
  tempoEl = h('div');
  setTempo();
  notationEl = h('div', { class: 'notation' });
  resultEl = h('div', { class: 'result' });
  padIn = h('div', { class: 'pad-in' });
  pad = h('div', { class: 'pad', onContextmenu: (e) => e.preventDefault() }, padIn);
  noGestures(pad);
  el.append(
    h('div', { class: 'row' }, seg,
      h('button', { class: 'icon', 'aria-label': 'Rhythm options', onClick: openOptions }, icon('sliders'))),
    h('div', { class: 'row ctl' }, levelSel,
      select(Object.keys(METERS).map((k) => [k, k]), S.meter, (v) => { S.meter = v; save(); setTempo(); fresh(); }, 'Meter'), tempoEl),
    notationEl, resultEl, pad);
  bars = generate(S);
  render();
}
const setTempo = () => tempoEl.replaceChildren(
  stepper(S.bpm, { min: 30, max: 200, fmt: (v) => METERS[S.meter].beatName + ' ' + v }, (v) => { S.bpm = v; save(); }));

export function hide() { running?.cancel(); }

function fresh() { running?.cancel(); bars = generate(S); result = null; note = ''; render(); }

function render() {
  const mode = S.mode;
  levelSel.hidden = mode === 'pulse';
  if (mode === 'pulse' && result) notationEl.innerHTML = pulseChart(result.points);
  else if (mode === 'pulse') notationEl.replaceChildren(h('div', { class: 'empty' }, 'Tap each beat. When the click drops out, keep going.'));
  else if (mode === 'echo' && !result) notationEl.replaceChildren(h('div', { class: 'empty' }, 'Listen, then tap it back.'));
  else notationEl.innerHTML = rhythmSvg(bars, METERS[S.meter]);

  resultEl.replaceChildren(...(result ? [
    h('span', { class: 'score ' + result.cls }, result.score + '%'),
    h('span', {}, result.line),
    ...(Math.abs(result.shift || 0) >= 60 ? [h('button', { class: 'chip', onClick: () => { state.settings.tap = null; save(); start(); } }, 'Recalibrate')] : []),
  ] : note ? [h('span', { class: 'muted' }, note)] : []));

  pad.querySelector('.stop')?.remove();
  if (running) return;
  const well = mode !== 'pulse' && result && result.score >= 85;
  const again = h('button', { class: 'btn big' + (well ? '' : ' primary'), onClick: start }, icon('play', 20), result ? 'Again' : 'Start');
  const next = mode !== 'pulse' && (mode === 'read' || result)
    && h('button', { class: 'btn big' + (well ? ' primary' : ''), onClick: fresh }, icon('refresh', 20), 'New');
  padIn.replaceChildren(h('div', { class: 'pad-btns' }, next, again));
}

/** The pad while something runs: a word for what to do, and the beat number. */
function runPad() {
  const word = h('div', { class: 'phase' }), count = h('div', { class: 'count' });
  padIn.replaceChildren(word, count);
  const stop = () => running?.cancel(true); // on the press: with another finger on the pad there would be no click
  pad.append(h('button', { class: 'icon stop', 'aria-label': 'Stop', onPointerdown: stop, onClick: stop }, icon('stop')));
  return { word, count };
}

/** The pattern, once to listen to first if it's an echo, with the first beat of the count-in at t0. */
function patternPlan(t0, kind, m, spb) {
  const spt = spb / m.beatTicks, barSec = m.beats * spb, len = bars.length * barSec, ons = onsets(bars, S.meter);
  const count = countIn(barSec), tP = t0 + count * barSec, mine = kind === 'echo' ? tP + len : tP;
  return {
    beats: [...beatsFor(t0, count, m, spb, true), ...(kind === 'echo' ? beatsFor(tP, bars.length, m, spb, true) : []),
      ...beatsFor(mine, bars.length, m, spb, S.click !== 'off', S.click === 'sub')],
    notes: kind === 'echo' ? ons.map((o) => ({ t: tP + o.tick * spt, dur: o.ticks * spt })) : [],
    exp: ons.map((o) => ({ t: mine + o.tick * spt, endT: mine + (o.tick + o.ticks) * spt, o })),
    phases: kind === 'echo' ? [[t0, 'Listen'], [mine - spb, 'Your turn']] : [],
    tP, mine, end: mine + len,
  };
}

/** Click and silence by turns: two bars heard, some silent, three times over, and one more heard. */
function pulsePlan(t0, m, spb) {
  const barSec = m.beats * spb, count = countIn(barSec), mine = t0 + count * barSec;
  const plan = { beats: beatsFor(t0, count, m, spb, true), exp: [], phases: [], tP: mine, mine, end: mine };
  const add = (n, audible) => {
    const bs = beatsFor(plan.end, n, m, spb, audible);
    plan.beats.push(...bs);
    plan.exp.push(...bs.map((b) => ({ t: b.t, silent: !audible })));
    plan.phases.push([plan.end - spb / 2, audible ? '' : 'Keep going']);
    plan.end += n * barSec;
  };
  for (let k = 0; k < 3; k++) { add(2, true); add(S.silent, false); }
  add(1, true);
  return plan;
}

const countIn = (barSec) => (barSec < 2 ? 2 : 1); // bars

function start() {
  const kind = S.mode;
  if (kind !== 'pulse' && !state.settings.tap) return firstTaps();
  const m = METERS[S.meter], spb = 60 / S.bpm;
  for (const ev of bars.flat()) { ev.cls = ''; ev.label = ''; }
  result = null; note = '';
  running = { cancel() {} };
  render();
  const { word, count } = runPad();
  let plan, beats, shownBeat;
  running = perform((t0) => {
    plan = kind === 'pulse' ? pulsePlan(t0, m, spb) : patternPlan(t0, kind, m, spb);
    beats = plan.beats.filter((b) => !b.sub);
    return plan;
  }, pad, {
    onFrame: (now) => {
      const b = beats.findLast((x) => x.t <= now);
      if (b !== shownBeat) {
        shownBeat = b;
        count.textContent = b && b.audible ? b.beat : '';
        count.className = 'count' + (b && b.t < plan.tP - 1e-6 ? ' in' : '');
      }
      const w = plan.phases.findLast(([t]) => t <= now)?.[1] ?? '';
      if (word.textContent !== w) word.textContent = w;
      if (kind === 'read') highlight(now, plan.exp);
    },
    onDone: (taps) => {
      running = null;
      if (taps) judge(kind, plan.exp, taps, plan.mine, plan.end, spb);
      render();
    },
  });
}

function judge(kind, exp, taps, from, to, spb) {
  if (kind === 'pulse') result = judgePulse(exp, taps.filter((tp) => tp.t > from - 0.4), spb);
  else {
    result = judgeNotes(exp, taps.filter((tp) => tp.t > from - 0.3), to);
    exp.forEach((e, i) => Object.assign(e.o.ev, result.marks[i]));
  }
  result.cls = result.score >= 85 ? 'good' : result.score >= 60 ? 'near' : 'bad';
  pushRecent(S.recent[kind], result.score);
  save();
}

function highlight(now, exp) {
  const cur = exp.findLast((e) => e.t <= now + 0.02 && now < e.endT)?.o.ev.i;
  notationEl.querySelectorAll('.ev.now').forEach((g) => { if (+g.dataset.i !== cur) g.classList.remove('now'); });
  if (cur != null) notationEl.querySelector(`.ev[data-i="${cur}"]`)?.classList.add('now');
}

/** Each beat's distance from where the player's own taps on the click fall; late is up. */
function pulseChart(points) {
  const W = 360, H = 120, mid = H / 2, most = Math.max(150, ...points.map((p) => Math.abs(p.off ?? 0)));
  const x = (k) => 8 + (k / (points.length - 1)) * (W - 16), y = (o) => mid - (o / most) * (H / 2 - 10);
  let out = '', dots = '', path = '';
  points.forEach((p, k) => {
    if (!p.silent || points[k - 1]?.silent) return;
    let j = k; while (points[j + 1]?.silent) j++;
    out += `<rect class="silent-span" x="${x(k) - 4}" y="4" width="${x(j) - x(k) + 8}" height="${H - 8}" rx="4"/>`;
  });
  points.forEach((p, k) => {
    if (p.off == null) return;
    path += (points[k - 1]?.off != null ? 'L' : 'M') + x(k).toFixed(1) + ' ' + y(p.off).toFixed(1);
    dots += `<circle class="dot" cx="${x(k).toFixed(1)}" cy="${y(p.off).toFixed(1)}" r="2.6"/>`;
  });
  return `<svg class="pulse-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Timing of each beat">${out}`
    + `<line class="zero" x1="4" x2="${W - 4}" y1="${mid}" y2="${mid}"/><text class="axis" x="6" y="14">late</text><text class="axis" x="6" y="${H - 6}">early</text>`
    + `<path class="drift" d="${path}"/>${dots}</svg>`;
}

/* ---------- the phone's lag ---------- */

/** Tap along with 14 clicks in `padEl`. Calls back with { ms, spread }, 'unsteady', or (null, byPlayer) if stopped. */
function measureLag(padEl, word, count, onDone) {
  const spb = 0.75;
  let clicks;
  word.textContent = 'Tap with the clicks';
  return perform((t0) => {
    clicks = Array.from({ length: 14 }, (_, k) => t0 + k * spb);
    return { beats: clicks.map((t, k) => ({ t, accent: k % 4 === 0, audible: true })), end: clicks[13] + spb / 2 };
  }, padEl, {
    raw: true,
    onFrame: (now) => { count.textContent = clicks.filter((t) => t > now).length || ''; },
    onDone: (taps, byPlayer) => onDone(taps && (steadyLag(taps.map((x) => x.t), clicks.slice(3), spb) || 'unsteady'), byPlayer),
  });
}

/** Before the first run: measure the phone's lag, so that "late" means late. Stop goes on without; leaving asks again. */
function firstTaps() {
  result = null; note = '';
  running = { cancel() {} };
  render();
  const { word, count } = runPad();
  running = measureLag(pad, word, count, (lag, byPlayer) => {
    running = null;
    if (lag === 'unsteady') note = 'Not steady enough. Once more?';
    else if (lag || byPlayer) { state.settings.tap = { ms: lag ? lag.ms : 0 }; note = lag ? `Phone’s lag measured: ${lag.ms} ms` : ''; save(); }
    render();
  });
}

/** The same from Settings, in a pad of its own. Returns { cancel }. */
export function calibrate(host, onDone) {
  const word = h('div', { class: 'phase' }), count = h('div', { class: 'count' });
  const padEl = h('div', { class: 'pad' }, h('div', { class: 'pad-in' }, word, count));
  noGestures(padEl);
  host.replaceChildren(padEl);
  return measureLag(padEl, word, count, onDone);
}

/* ---------- options ---------- */

function openOptions() {
  openSheet('Rhythm', h('div', {},
    S.mode !== 'pulse' && field('Click', segmented([['beats', 'Beats'], ['sub', 'Subdivided'], ['off', 'Off']], S.click, (v) => { S.click = v; save(); }, 'small')),
    S.mode !== 'pulse' && field('Bars', segmented([[1, '1'], [2, '2'], [4, '4']], S.bars, (v) => { S.bars = v; save(); fresh(); }, 'small')),
    S.mode === 'pulse' && field('Silent bars', segmented([[1, '1'], [2, '2'], [4, '4']], S.silent, (v) => { S.silent = v; save(); }, 'small')),
  ));
}
