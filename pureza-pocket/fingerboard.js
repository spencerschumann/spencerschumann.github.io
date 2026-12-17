// A cello fingerboard under the finger: continuous pitch, true string proportions.
import { h, segmented, openSheet, field, chips, select, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import { STRINGS, hz, spell, spellAs, nameOf, tonicSpelling, keyName } from './notes.js';
import { noteSvg, fitsClef } from './notation.js';
import { Voice, Drone, playNote, audio } from './audio.js';
import { pick, pickWeighted, median, signed } from './util.js';

const S = state.board;
const STRING_MM = 690; // a full-size cello's vibrating length
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// Pure (just) intervals above the tonic, in cents.
const PURE = { 0: 0, 2: 204, 3: 316, 4: 386, 5: 498, 7: 702, 8: 814, 9: 884, 10: 996, 11: 1088 };
const GUIDES = ['lines', 'marks', 'none'];
const GUIDE_LABEL = { lines: 'Lines', marks: 'Marks', none: 'Bare' };

let canvas, cx, staffEl, infoEl, guideBtn;
let W = 0, H = 0, dpr = 1;
const fingers = new Map();
let target = null; // { string, s, midi, ref, sp, clef, deg?, done }
let reveal = null; // { string, refS, gotS }
let lastResult = null; // { text, cls }
let nextTimer = 0;
const drone = new Drone();
let visible = false;

const PAD_TOP = 18, PAD_BOTTOM = 26;
const enabled = () => STRINGS.map((_, i) => i).filter((i) => S.strings[i]);
const fmax = () => 1 - 2 ** (-(S.range + 0.7) / 12);
const yOf = (s) => PAD_TOP + ((1 - 2 ** (-s / 12)) / fmax()) * (H - PAD_TOP - PAD_BOTTOM);
function sOf(y) {
  const f = Math.min(0.95, Math.max(0, ((y - PAD_TOP) / (H - PAD_TOP - PAD_BOTTOM)) * fmax()));
  return -12 * Math.log2(1 - f);
}
const colW = () => W / enabled().length;
const xOfString = (si) => (enabled().indexOf(si) + 0.5) * colW();
const stringAt = (x) => { const en = enabled(); return en[Math.max(0, Math.min(en.length - 1, Math.floor(x / colW())))]; };

export function mount(el) {
  const seg = segmented([['free', 'Free'], ['read', 'Read'], ['ear', 'Ear'], ['drone', 'Drone']], S.mode, (m) => {
    S.mode = m; save(); enter();
  });
  staffEl = h('div', { class: 'fb-staff' });
  infoEl = h('div', { class: 'fb-info' });
  canvas = h('canvas', { class: 'board' });
  guideBtn = h('button', { class: 'pill', 'aria-label': 'Guides on the fingerboard', onClick: cycleGuides });
  const wrap = h('div', { class: 'board-wrap' }, canvas);
  const tools = h('div', { class: 'fb-tools' }, guideBtn,
    h('button', { class: 'icon', 'aria-label': 'Fingerboard options', onClick: openOptions }, icon('sliders')));
  el.append(seg, h('div', { class: 'fb-prompt' }, staffEl, infoEl, tools), wrap);
  cx = canvas.getContext('2d');
  new ResizeObserver(() => resize(wrap)).observe(wrap);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

export function show() { visible = true; enter(); }
export function hide() {
  visible = false;
  drone.stop();
  for (const f of fingers.values()) f.v.release();
  fingers.clear();
  clearTimeout(nextTimer);
}

function enter() {
  clearTimeout(nextTimer);
  reveal = null;
  lastResult = null;
  target = null;
  guideBtn.textContent = GUIDE_LABEL[S.guides[S.mode]];
  if (S.mode === 'drone' && visible) drone.start(hz(36 + S.tonic)); else drone.stop();
  if (S.mode === 'free') renderFree(); else newTarget();
  draw();
}

function cycleGuides() {
  const g = S.guides[S.mode];
  S.guides[S.mode] = GUIDES[(GUIDES.indexOf(g) + 1) % GUIDES.length];
  guideBtn.textContent = GUIDE_LABEL[S.guides[S.mode]];
  save();
  draw();
}

function resize(wrap) {
  dpr = window.devicePixelRatio || 1;
  W = wrap.clientWidth; H = wrap.clientHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  draw();
}

/* ---------- targets ---------- */

function candidates() {
  const out = [];
  for (const i of enabled()) for (let s = 1; s <= S.range; s++) out.push({ string: i, s, midi: STRINGS[i].midi + s });
  return out;
}
function weight(c) {
  const e = S.notes[c.string + ':' + c.s];
  return e == null ? 2.5 : 1 + Math.min(e, 60) / 12;
}
function chooseClef(step) {
  const on = Object.keys(S.clefs).filter((k) => S.clefs[k]);
  const fit = on.filter((k) => fitsClef(step, k));
  if (fit.length) return pick(fit);
  const order = ['bass', 'tenor', 'treble'];
  return step < 28 ? order.find((k) => S.clefs[k]) || 'bass' : [...order].reverse().find((k) => S.clefs[k]) || 'treble';
}

function newTarget() {
  clearTimeout(nextTimer);
  reveal = null;
  let pool = candidates();
  if (S.mode === 'drone') {
    const scale = S.minor ? MINOR : MAJOR;
    pool = pool.filter((c) => scale.includes((((c.midi - S.tonic) % 12) + 12) % 12));
  }
  if (target && pool.length > 1) pool = pool.filter((c) => c.midi !== target.midi || c.string !== target.string);
  const c = pickWeighted(pool, weight);
  let sp, ref = c.midi, deg = null;
  if (S.mode === 'drone') {
    const iv = (((c.midi - S.tonic) % 12) + 12) % 12;
    deg = (S.minor ? MINOR : MAJOR).indexOf(iv);
    const t = tonicSpelling(S.tonic, S.minor);
    sp = spellAs(c.midi, (t.letter + deg) % 7);
    ref = c.midi - iv + PURE[iv] / 100;
  } else {
    sp = spell(c.midi, Math.random() < 0.5);
  }
  target = { ...c, ref, sp, deg, clef: chooseClef(sp.step), done: false };
  renderTarget();
  if (S.mode === 'ear') setTimeout(playTarget, 250);
  draw();
}

function playTarget() {
  if (!target) return;
  const c = audio();
  playNote(hz(target.midi), c.currentTime + 0.05, 1.3);
}

/* ---------- prompt area ---------- */

function recentChip() {
  const r = S.recent[S.mode];
  if (!r || r.length < 3) return null;
  return h('span', { class: 'chip-stat', title: 'Typical miss, last ' + Math.min(r.length, 20) }, '±' + Math.round(median(r.slice(-20))) + '¢');
}

function renderTarget() {
  const showNote = S.mode !== 'ear' || (target && target.done);
  staffEl.replaceChildren();
  if (showNote) staffEl.innerHTML = noteSvg(target.sp, target.clef);
  else staffEl.append(h('button', { class: 'big-play', 'aria-label': 'Play the note again', onClick: playTarget }, icon('replay', 30)));
  const where = h('div', { class: 'fb-where' },
    h('span', { class: 'str-chip' }, STRINGS[target.string].name + ' string'),
    S.mode === 'drone' ? h('span', { class: 'deg-chip' }, String(target.deg + 1)) : null,
    recentChip());
  const res = lastResult
    ? h('div', { class: 'fb-result ' + lastResult.cls }, lastResult.text)
    : h('div', { class: 'fb-result muted' }, S.mode === 'drone' ? 'over ' + keyName(S.tonic, S.minor).replace(' major', '').replace(' minor', ' m') : '');
  infoEl.replaceChildren(where, res);
}

function renderFree() {
  const f = fingers.values().next().value;
  staffEl.replaceChildren();
  if (!f) { infoEl.replaceChildren(h('div', { class: 'fb-big muted' }, '—')); return; }
  const m = Math.round(f.m);
  const sp = spell(m, false);
  staffEl.innerHTML = noteSvg(sp, chooseClef(sp.step));
  const c = Math.round((f.m - m) * 100);
  const cls = Math.abs(c) <= 10 ? 'good' : Math.abs(c) <= 25 ? 'near' : 'bad';
  infoEl.replaceChildren(h('div', { class: 'fb-big' }, nameOf(sp), h('span', { class: 'cents ' + cls }, signed(c) + '¢')));
}

/* ---------- touch ---------- */

/** Pointer position in board pixels (offsetX/Y are unreliable when the page is scaled). */
function local(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
}

function down(e) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  const [x, y] = local(e);
  const si = stringAt(x);
  const s = sOf(y);
  const m = STRINGS[si].midi + s;
  const v = new Voice();
  v.start(hz(m));
  fingers.set(e.pointerId, { si, s, m, v, samples: [{ t: e.timeStamp, m }] });
  if (target && target.done) reveal = null;
  if (S.mode === 'free') renderFree();
  draw();
}

function move(e) {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) {
    f.s = sOf(local(ev)[1]);
    f.m = STRINGS[f.si].midi + f.s;
    f.samples.push({ t: ev.timeStamp, m: f.m });
  }
  if (f.samples.length > 400) f.samples.splice(0, 200);
  f.v.glide(hz(f.m));
  if (S.mode === 'free') renderFree();
  draw();
}

function up(e) {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  fingers.delete(e.pointerId);
  f.v.release();
  if (e.type === 'pointerup') commit(f, e.timeStamp);
  if (S.mode === 'free') renderFree();
  draw();
}

/** The finger lifted: judge where it rested over its last moment. */
function commit(f, tUp) {
  if (S.mode === 'free' || !target || target.done) return;
  if (tUp - f.samples[0].t < 250) return; // a brush, not an answer
  const win = f.samples.filter((p) => p.t >= tUp - 330 && p.t <= tUp - 40);
  const m = median((win.length ? win : f.samples.slice(-3)).map((p) => p.m));
  const cents = Math.round((m - target.ref) * 100);
  const a = Math.abs(cents);
  if (a > 100) {
    lastResult = { text: nameOf(spell(Math.round(m), target.sp.acc < 0)), cls: 'bad' };
  } else {
    let text = nameOf(target.sp) + '  ' + signed(cents) + '¢';
    if (f.si === target.string) {
      const sT = target.ref - STRINGS[f.si].midi, sA = m - STRINGS[f.si].midi;
      const mm = STRING_MM * (2 ** (-sT / 12) - 2 ** (-sA / 12));
      const r = Math.round(mm * 10) / 10;
      if (Math.abs(r) >= 0.5) text += ' · ' + signed(Math.abs(r) >= 3 ? Math.round(r) : r) + ' mm';
    }
    lastResult = { text, cls: a <= 10 ? 'good' : a <= 25 ? 'near' : 'bad' };
  }
  const key = target.string + ':' + target.s;
  const prev = S.notes[key];
  S.notes[key] = Math.min(100, prev == null ? a : 0.65 * prev + 0.35 * a);
  pushRecent(S.recent[S.mode], Math.min(a, 100));
  save();
  target.done = true;
  reveal = { string: target.string, refS: target.ref - STRINGS[target.string].midi, gotS: m - STRINGS[f.si].midi, gotString: f.si };
  renderTarget();
  nextTimer = setTimeout(() => { lastResult = null; newTarget(); }, a <= 25 ? 1300 : 2200);
}

/* ---------- drawing ---------- */

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function draw() {
  if (!cx || !W) return;
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cx.clearRect(0, 0, W, H);
  const en = enabled();
  const cw = colW();
  // ebony
  cx.fillStyle = '#231915';
  roundRect(0, 0, W, H, 14); cx.fill();
  // nut
  cx.fillStyle = '#e9dcc4';
  cx.fillRect(0, PAD_TOP - 6, W, 5);

  const guide = S.guides[S.mode];
  cx.font = '11px system-ui, sans-serif';
  cx.textBaseline = 'middle';
  if (guide === 'lines') {
    en.forEach((si, col) => {
      const x = (col + 0.5) * cw;
      for (let s = 1; s <= S.range; s++) {
        const sp = spell(STRINGS[si].midi + s, false);
        const y = yOf(s);
        const natural = sp.acc === 0;
        cx.strokeStyle = natural ? 'rgba(240,225,200,.38)' : 'rgba(240,225,200,.16)';
        cx.lineWidth = 1;
        cx.beginPath(); cx.moveTo(x - cw * 0.32, y); cx.lineTo(x + cw * 0.32, y); cx.stroke();
        if (natural) {
          cx.fillStyle = 'rgba(240,225,200,.55)';
          cx.fillText(nameOf(sp, false), x - cw * 0.32 - 1 - 8, y);
        }
      }
    });
  } else if (guide === 'marks') {
    // Landmarks a cellist feels: the fourth (next string's note), the fifth, the octave.
    for (const s of [5, 7, 12]) {
      if (s > S.range) continue;
      const y = yOf(s);
      cx.fillStyle = 'rgba(240,225,200,.5)';
      en.forEach((_, col) => {
        const x = col * cw + (col < en.length - 1 ? cw : 0);
        if (col < en.length - 1) { cx.beginPath(); cx.arc(x, y, s === 12 ? 4 : 3, 0, 7); cx.fill(); }
      });
      if (en.length === 1) { cx.beginPath(); cx.arc(cw * 0.15, y, 3, 0, 7); cx.fill(); }
    }
  }

  // strings
  en.forEach((si, col) => {
    const x = (col + 0.5) * cw;
    const grad = cx.createLinearGradient(x - 3, 0, x + 3, 0);
    grad.addColorStop(0, '#8d7a5c'); grad.addColorStop(0.5, '#f1e4c8'); grad.addColorStop(1, '#8d7a5c');
    cx.strokeStyle = grad;
    cx.lineWidth = 4.2 - si * 0.6;
    cx.beginPath(); cx.moveTo(x, PAD_TOP - 6); cx.lineTo(x, H); cx.stroke();
    cx.fillStyle = 'rgba(240,225,200,.45)';
    cx.textAlign = 'center';
    cx.fillText(STRINGS[si].name, x + 12, H - 12);
    cx.textAlign = 'start';
  });

  // where it was, and where it should have been
  if (reveal && en.includes(reveal.string)) {
    const x = xOfString(reveal.string);
    const y = yOf(reveal.refS);
    cx.strokeStyle = css('--accent') || '#c76a4a';
    cx.lineWidth = 3;
    cx.beginPath(); cx.moveTo(x - cw * 0.38, y); cx.lineTo(x + cw * 0.38, y); cx.stroke();
    if (en.includes(reveal.gotString)) {
      cx.strokeStyle = 'rgba(255,255,255,.85)';
      cx.lineWidth = 2;
      cx.beginPath(); cx.arc(xOfString(reveal.gotString), yOf(reveal.gotS), 15, 0, 7); cx.stroke();
    }
  }

  for (const f of fingers.values()) {
    if (!en.includes(f.si)) continue;
    const x = xOfString(f.si), y = yOf(f.s);
    cx.fillStyle = 'rgba(199,106,74,.32)';
    cx.beginPath(); cx.arc(x, y, 26, 0, 7); cx.fill();
    cx.fillStyle = 'rgba(232,140,104,.95)';
    cx.beginPath(); cx.arc(x, y, 9, 0, 7); cx.fill();
  }
}

function roundRect(x, y, w, hgt, r) {
  cx.beginPath();
  cx.moveTo(x + r, y); cx.arcTo(x + w, y, x + w, y + hgt, r); cx.arcTo(x + w, y + hgt, x, y + hgt, r);
  cx.arcTo(x, y + hgt, x, y, r); cx.arcTo(x, y, x + w, y, r); cx.closePath();
}

/* ---------- options ---------- */

function openOptions() {
  const body = h('div', {},
    field('Strings', chips(STRINGS.map((s, i) => [i, s.name]), enabled(), (on) => {
      S.strings = STRINGS.map((_, i) => on.includes(i)); save(); enter();
    })),
    field('Up to', select([[5, 'First position'], [7, 'Fourth position'], [12, 'Octave'], [19, 'Thumb position']], S.range, (v) => {
      S.range = +v; save(); enter();
    }, 'Highest note')),
    field('Clefs', chips([['bass', 'Bass'], ['tenor', 'Tenor'], ['treble', 'Treble']], Object.keys(S.clefs).filter((k) => S.clefs[k]), (on) => {
      for (const k in S.clefs) S.clefs[k] = on.includes(k); save(); if (S.mode !== 'free') newTarget();
    })),
    S.mode === 'drone' ? field('Drone',
      select([...Array(12).keys()].map((pc) => [pc, keyName(pc, false).replace(' major', '')]), S.tonic, (v) => { S.tonic = +v; save(); enter(); }, 'Key'),
      segmented([[false, 'Major'], [true, 'Minor']], S.minor, (v) => { S.minor = v; save(); enter(); }, 'small')) : null,
  );
  openSheet('Fingerboard', body);
}

