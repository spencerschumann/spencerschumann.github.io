// A cello fingerboard under the fingers: continuous pitch, true string proportions,
// seen as the player sees it, with the A string on the left.
import { h, segmented, openSheet, field, chips, select, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import {
  STRINGS, MAJOR, MINOR, GOOD_CENTS, OK_CENTS, centsClass, STRING_MM, frac, semis, hz, pure, semisAbove,
  spell, spellAs, nameOf, tonicSpelling, tonicName, keyName, fifthsOf,
} from './notes.js';
import { noteSvg, lineSvg, clefFor, scoreClef, suits } from './notation.js';
import { Voice, Drone, playNote, audio, canSound } from './audio.js';
import { TUNES, tuneById, chooseTonic, buildLine, lineInsight } from './tunes.js';
import { pickWeighted, median, signed, noGestures } from './util.js';

const S = state.board;

// Where on the strings: notes asked for run from lo to hi, the board shows from–to (semitones above the open string).
const PLACES = {
  first: { label: 'First position', lo: 1, hi: 6, from: 0, to: 6.7, center: 52 },
  neck: { label: 'Up to fourth', lo: 1, hi: 10, from: 0, to: 10.8, center: 55 },
  upper: { label: 'Upper positions', lo: 10, hi: 19, from: 9.2, to: 19.8, center: 67 },
  all: { label: 'Whole string', lo: 1, hi: 19, from: 0, to: 19.8, center: 60 },
};
const REACH = [12, 12, 15, 19]; // how far up each string (C G D A) is much played
const HARMONICS = [5, 7, 12, 19]; // a quarter, a third, a half and two thirds of the string
const SHOULDER = 9; // about where the neck meets the body
const WRONG_CENTS = 60; // in a tune, further off than this is another note

const NUT = 44; // height of the strip above the nut, where the open strings are
const FOOT = 12;

let canvas, cx, hintEl, promptEl, droneBtn;
let W = 0, H = 0, dpr = 1, dirty = false, visible = false;

let target = null; // Read, Match: { n, at, string, s, midi, ref, sp, deg, clef, tries, done }
let line = null; // Tune: { tune, k, tonic, clef, fifths, notes: [{ midi, sp, ref, off, open, tries }], i, done }
let result = null; // { text, cls }
let marks = []; // places shown on the board after an answer: { string, s, cls: 'want' | 'good' | 'near' | 'bad' }
let last = null; // Free: the last pitch, as a MIDI number
let serial = 0, timer = 0;
let playing = []; // reference notes sounding
const drone = new Drone();

/* ---------- geometry ---------- */

const view = () => PLACES[S.place] || PLACES.neck;
const shown = () => [3, 2, 1, 0].filter((i) => S.mode === 'tune' || S.strings[i]);
const colW = () => W / shown().length;
const xOf = (si) => (shown().indexOf(si) + 0.5) * colW();
function stringAt(x) {
  const on = shown();
  return on[Math.max(0, Math.min(on.length - 1, Math.floor(x / colW())))];
}
function yOf(s) {
  const v = view(), a = frac(v.from);
  return NUT + ((frac(s) - a) / (frac(v.to) - a)) * (H - NUT - FOOT);
}
function sOf(y) {
  const v = view(), a = frac(v.from);
  const f = a + ((y - NUT) / (H - NUT - FOOT)) * (frac(v.to) - a);
  return Math.max(v.from, semis(Math.min(0.9, Math.max(0, f))));
}

/* ---------- screen ---------- */

export function mount(el) {
  const seg = segmented([['free', 'Free'], ['read', 'Read'], ['match', 'Match'], ['tune', 'Tune']], S.mode, (m) => {
    S.mode = m; save(); enter();
  });
  droneBtn = h('button', { class: 'pill', onClick: () => { S.drone = !S.drone; save(); enter(true); } });
  promptEl = h('div', { class: 'fb-prompt' });
  canvas = h('canvas', { class: 'board' });
  hintEl = h('div', { class: 'fb-hint' }, 'Press, slide until it’s right, lift');
  const wrap = h('div', { class: 'board-wrap' }, canvas, hintEl);
  el.append(
    h('div', { class: 'row' }, seg, droneBtn,
      h('button', { class: 'icon', 'aria-label': 'Fingerboard options', onClick: openOptions }, icon('sliders'))),
    promptEl, wrap);
  cx = canvas.getContext('2d');
  new ResizeObserver(() => resize(wrap)).observe(wrap);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  noGestures(canvas);
}

export function show() { visible = true; enter(true); }
export function hide() {
  visible = false;
  clearTimeout(timer);
  quiet();
  drone.stop();
  fingers.clear();
  for (const st of strings) { st.voice?.release(); Object.assign(st, { fingers: [], top: null, voice: null, seg: null, segs: [] }); }
}

/** Start the current mode; `keep` goes on with the same line of a tune. */
function enter(keep = false) {
  const same = keep && S.mode === 'tune' ? line : null;
  clearTimeout(timer);
  quiet();
  target = line = last = result = null;
  marks = [];
  if (S.mode === 'tune') newLine(same ? same.k : 0, same);
  else if (S.mode !== 'free') newTarget();
  else render();
  setDrone();
  repaint();
}

const tonicPc = () => (S.mode === 'tune' && line ? line.tonic % 12 : S.tonic);
function setDrone() {
  if (S.drone && visible) drone.start(hz(36 + tonicPc())); else drone.stop();
  droneBtn.setAttribute('aria-pressed', String(S.drone));
  droneBtn.textContent = S.drone ? 'Drone ' + tonicName(tonicPc(), S.mode === 'tune' ? line.tune.minor : S.minor) : 'Drone';
}

function quiet() { playing.forEach((n) => n.stop()); playing = []; }

function resize(wrap) {
  dpr = window.devicePixelRatio || 1;
  W = wrap.clientWidth; H = wrap.clientHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  draw();
}

/* ---------- Read and Match: one note at a time ---------- */

const clefsOn = () => Object.keys(S.clefs).filter((k) => S.clefs[k]);

function newTarget() {
  clearTimeout(timer);
  result = null;
  marks = [];
  const v = view(), scale = S.minor ? MINOR : MAJOR;
  let pool = [];
  for (const i of shown()) {
    for (let s = v.lo; s <= (v === PLACES.upper ? v.hi : Math.min(v.hi, REACH[i])); s++) {
      const midi = STRINGS[i].midi + s;
      if (!S.drone || scale.includes(semisAbove(midi, S.tonic))) pool.push({ string: i, s, midi });
    }
  }
  const prefer = (test) => { const some = pool.filter(test); if (some.length) pool = some; };
  if (S.mode === 'read') prefer((c) => clefsOn().some((k) => [false, true].every((flat) => suits(spell(c.midi, flat).step, k))));
  if (target) prefer((c) => c.midi !== target.midi);
  // Notes that have gone badly, or not been asked yet, come up more; high up, the upper strings do.
  const c = pickWeighted(pool, (x) => {
    const e = S.notes[x.string + ':' + x.s];
    return (e == null ? 2.5 : 1 + Math.min(e, 60) / 12) * (v === PLACES.upper ? [0.15, 0.4, 1, 1.6][x.string] : 1);
  });
  let sp, deg = null, ref = c.midi;
  if (S.drone) {
    deg = scale.indexOf(semisAbove(c.midi, S.tonic));
    sp = spellAs(c.midi, (tonicSpelling(S.tonic, S.minor).letter + deg) % 7);
    ref = pure(c.midi, S.tonic);
  } else sp = spell(c.midi, Math.random() < 0.5);
  target = { ...c, n: ++serial, at: performance.now(), ref, sp, deg, clef: clefFor(sp.step, clefsOn()), tries: 0, done: false };
  if (S.mode === 'match' && canSound()) timer = setTimeout(playTarget, 250);
  render();
  repaint();
}

function playTarget() {
  const c = audio();
  quiet();
  playing = [playNote(hz(target.ref), c.currentTime + 0.05, 1.4)];
}

/** A finger has settled on pitch `m` on string `si` and lifted. */
function answer(m, si) {
  const t = target, cents = Math.round((m - t.ref) * 100), a = Math.abs(cents);
  if (si !== t.string && a <= 100) { // the right note, but not where it was asked for: no try at it yet
    result = { text: nameOf(t.sp) + ', wrong string', cls: 'near' };
    marks = [];
    render();
    repaint();
    return;
  }
  if (!t.tries++) { // the first try is the one that counts
    const key = t.string + ':' + t.s, was = S.notes[key];
    S.notes[key] = Math.min(100, was == null ? a : 0.65 * was + 0.35 * a);
    pushRecent(S.recent[S.mode], Math.min(a, 100));
    S.seen = true;
    save();
  }
  let text;
  if (a > 100) text = 'Played ' + nameOf(spell(m, t.sp.acc < 0));
  else {
    text = nameOf(t.sp) + ' ' + signed(cents) + '¢';
    const mm = STRING_MM * Math.abs(frac(m - STRINGS[si].midi) - frac(t.ref - STRINGS[si].midi));
    if (a > GOOD_CENTS) text += ' · ' + Math.round(mm) + ' mm';
  }
  result = { text, cls: centsClass(cents) };
  marks = [{ string: t.string, s: t.ref - STRINGS[t.string].midi, cls: 'want' }, { string: si, s: m - STRINGS[si].midi, cls: result.cls }];
  if (a > GOOD_CENTS) { quiet(); playing = [playNote(hz(t.ref), audio().currentTime + 0.12, 0.9)]; } // how it should have been
  if (a <= OK_CENTS) { // found; otherwise the same note again
    t.done = true;
    timer = setTimeout(newTarget, a <= GOOD_CENTS ? 900 : 1500);
  }
  render();
  repaint();
}

/* ---------- Tune: a line of notes, checked at its end ---------- */

/** Set out line `k` of the tune: in the key of `same`, or in a key that lies well on this part of the strings. */
function newLine(k, same = null) {
  const tune = tuneById(S.tune.id), v = view(), was = line ? line.tonic % 12 : null;
  const playable = (m) => STRINGS.some((x) => { const s = m - x.midi; return s === 0 || (s >= Math.max(1, v.from) && s <= v.to); });
  const all = (t) => tune.lines.flatMap((_, j) => buildLine(tune, j, t));
  const stays = same && all(same.tonic).every((n) => playable(n.midi));
  const tonic = stays ? same.tonic
    : chooseTonic(tune, S.tune.key, playable, v.center, was) ?? chooseTonic(tune, 'any', playable, v.center, was);
  result = null;
  marks = [];
  line = {
    tune, k, tonic,
    clef: scoreClef(all(tonic).map((n) => n.sp.step), clefsOn()),
    fifths: fifthsOf(tonic % 12, tune.minor),
    notes: buildLine(tune, k, tonic).map((n) => ({ ...n, ref: S.drone ? pure(n.midi, tonic % 12) : n.midi, off: null, open: false, tries: 0 })),
    i: 0, done: false,
  };
  render();
  repaint();
}

function nextLine() {
  quiet();
  if (line.k + 1 < line.tune.lines.length) newLine(line.k + 1, line);
  else { newLine(0); setDrone(); } // round again, in another key unless one is chosen
}

function hearLine() {
  const t = audio().currentTime + 0.08;
  quiet();
  playing = line.notes.map((n, i) => playNote(hz(n.ref), t + i * 0.5, 0.45));
}

/** One note of the tune has ended, at pitch `m`. */
function tuneNote(seg, m = settled(seg)) {
  const L = line;
  if (L.done || seg.end - seg.from < (seg.open ? 40 : 110)) return;
  const n = L.notes[L.i], off = Math.round((m - n.ref) * 100);
  if (Math.abs(off) > WRONG_CENTS) {
    if (seg.open || !seg.fresh) return; // an open string to check against, or a finger that was waiting underneath
    result = { text: 'Played ' + nameOf(spell(m, L.fifths < 0)), cls: 'bad' };
    if (++n.tries >= 2) {
      marks = shown().map((i) => ({ string: i, s: n.midi === STRINGS[i].midi ? 0 : n.ref - STRINGS[i].midi, cls: 'want' }))
        .filter((x) => x.s === 0 || (x.s >= view().from && x.s <= view().to));
    }
  } else {
    n.off = off;
    n.open = seg.open;
    result = null;
    marks = [];
    if (++L.i === L.notes.length) endLine();
  }
  render();
  repaint();
}

function endLine() {
  const L = line, wrong = L.notes.filter((n) => n.tries).length;
  L.done = true;
  const r = lineInsight(L.notes.map((n) => (n.open ? null : n.off)), L.notes.map((n) => nameOf(n.sp)));
  const rest = r.text === 'In tune' ? 'the rest in tune' : r.text.replace(/^(Drifts|All)/, (w) => w.toLowerCase());
  result = wrong ? { text: `${wrong} wrong note${wrong > 1 ? 's' : ''}, ${rest}`, cls: 'bad' } : r;
  S.seen = true;
  save();
}

/* ---------- prompt ---------- */

function typical() {
  const r = S.recent[S.mode];
  return r && r.length >= 5 ? h('span', { class: 'fb-typical' }, 'typical ±' + Math.round(median(r.slice(-20))) + '¢') : null;
}
const ORDINAL = ['Tonic', '2nd', '3rd', '4th', '5th', '6th', '7th'];

function render() {
  hintEl.hidden = S.seen || S.mode === 'free';
  promptEl.classList.toggle('wide', S.mode === 'tune');
  if (S.mode === 'free') return renderFree();
  if (S.mode === 'tune') return renderTune();
  const t = target;
  const left = S.mode === 'read'
    ? h('div', { class: 'fb-staff', html: noteSvg(t.sp, t.clef) })
    : h('div', { class: 'fb-staff' }, h('button', { class: 'big-play', 'aria-label': 'Hear the note', onClick: playTarget }, icon('play', 32)));
  promptEl.replaceChildren(left, h('div', { class: 'fb-info' },
    h('div', { class: 'fb-where' },
      h('span', { class: 'str-chip' }, STRINGS[t.string].name + ' string'),
      t.deg != null && h('span', { class: 'muted' }, ORDINAL[t.deg] + (t.deg ? ' of ' : ' ') + tonicName(S.tonic, S.minor)),
      typical()),
    h('div', { class: 'fb-result ' + (result ? result.cls : '') }, h('span', {}, result ? result.text : ''),
      result && !t.done && h('button', { class: 'icon', 'aria-label': 'Next note', onClick: newTarget }, icon('next')))));
}

let free = null; // the elements of the Free prompt, updated as the finger moves
function renderFree() {
  if (last == null) {
    free = null;
    promptEl.replaceChildren(h('div', { class: 'empty' }, 'Touch a string and slide'));
    return;
  }
  if (!free) {
    free = { n: null, staff: h('div', { class: 'fb-staff' }), name: h('span'), cents: h('span'), big: h('div') };
    free.big.append(free.name, free.cents);
    promptEl.replaceChildren(free.staff, h('div', { class: 'fb-info' }, free.big));
  }
  const n = Math.round(last), c = Math.round((last - (S.drone ? pure(n, S.tonic) : n)) * 100);
  if (free.n !== n) {
    const sp = S.drone ? inKey(n) : spell(n);
    free.n = n;
    free.staff.innerHTML = noteSvg(sp, clefFor(sp.step, clefsOn(), true));
    free.name.textContent = nameOf(sp);
  }
  free.cents.textContent = signed(c) + '¢';
  free.cents.className = 'cents ' + centsClass(c);
  free.big.className = 'fb-big' + (strings.some((st) => st.voice) ? '' : ' muted');
}
/** A note's spelling in the drone's key, if it belongs to it. */
function inKey(midi) {
  const deg = (S.minor ? MINOR : MAJOR).indexOf(semisAbove(midi, S.tonic));
  return deg < 0 ? spell(midi, fifthsOf(S.tonic, S.minor) < 0) : spellAs(midi, (tonicSpelling(S.tonic, S.minor).letter + deg) % 7);
}

function renderTune() {
  const L = line;
  const notes = L.notes.map((n, i) => {
    if (!L.done) return { sp: n.sp, cls: i < L.i ? 'past' : '' };
    if (n.tries) return { sp: n.sp, cls: 'bad', label: '×' };
    if (n.open) return { sp: n.sp, cls: 'good' };
    return { sp: n.sp, cls: centsClass(n.off), label: Math.abs(n.off) > GOOD_CENTS ? signed(n.off) : '' };
  });
  promptEl.replaceChildren(
    h('div', { class: 'fb-line', html: lineSvg(notes, L.clef, L.fifths, L.done ? -1 : L.i) }),
    h('div', { class: 'fb-line-row' },
      h('button', { class: 'icon', 'aria-label': 'Hear the line', onClick: hearLine }, icon('play', 20)),
      h('div', { class: 'fb-line-text ' + (result ? 'said ' + result.cls : 'muted') }, result ? result.text : L.tune.name + ' · ' + keyName(L.tonic % 12, L.tune.minor)),
      h('button', { class: 'icon' + (L.done ? ' go' : ''), 'aria-label': 'Next line', onClick: nextLine }, icon('next'))));
}

/* ---------- fingers ---------- */

// Each string sounds one note: the finger nearest the bridge. Lift it, and the finger behind it sounds again.
// A `seg` is one such note: { fresh (its finger just landed), serial, from, end, open, path: [{ t, m }] }.
const strings = STRINGS.map(() => ({ fingers: [], top: null, voice: null, seg: null, segs: [] }));
const fingers = new Map(); // pointerId -> { si, s, open }

/** Pointer position in board pixels. */
function local(e) {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) * W) / r.width, ((e.clientY - r.top) * H) / r.height];
}
/** At the nut or above it, the string is open. */
function put(f, y) {
  f.s = y < NUT ? 0 : sOf(y);
  f.open = f.s < 0.2;
  if (f.open) f.s = 0;
}

function down(e) {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  const [x, y] = local(e), f = { si: stringAt(x) };
  if (S.mode === 'tune') { quiet(); if (line.done) newLine(line.k, line); } // touching the board plays the line again
  put(f, y);
  fingers.set(e.pointerId, f);
  strings[f.si].fingers.push(f);
  sound(f.si, e.timeStamp, f);
}

function move(e) {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  const evs = e.getCoalescedEvents?.() ?? [];
  for (const ev of evs.length ? evs : [e]) { put(f, local(ev)[1]); sound(f.si, ev.timeStamp); }
}

function up(e) {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  fingers.delete(e.pointerId);
  strings[f.si].fingers = strings[f.si].fingers.filter((x) => x !== f);
  sound(f.si, e.timeStamp, null, e.type === 'pointercancel');
}

/** Bring a string's sound in line with the fingers on it. */
function sound(si, t, landed = null, cancelled = false) {
  const st = strings[si];
  const top = st.fingers.reduce((a, f) => (a && a.s >= f.s ? a : f), null);
  if (top !== st.top) {
    if (st.seg) { st.seg.end = t; if (S.mode === 'tune' && !cancelled) tuneNote(st.seg); }
    st.seg = top ? { fresh: top === landed, serial, from: t, end: t, open: top.open, path: [] } : null;
    if (top) st.segs.push(st.seg);
    st.top = top;
  }
  if (top) {
    const m = STRINGS[si].midi + top.s;
    st.seg.open = top.open;
    st.seg.path.push({ t, m });
    if (st.seg.path.length > 800) st.seg.path.splice(0, 400);
    if (S.mode === 'tune') shift(st, t, m);
    if (st.voice) st.voice.glide(hz(m)); else st.voice = new Voice(hz(m));
    last = m;
  } else if (st.voice) {
    const segs = st.segs;
    st.voice.release(segs[segs.length - 1].open ? 0.35 : 0.05); // an open string rings on
    st.voice = null;
    st.segs = [];
    if (!cancelled && (S.mode === 'read' || S.mode === 'match')) lifted(si, segs);
  }
  if (S.mode === 'free') renderFree();
  repaint();
}

/** The median pitch of a path from t0 to t1; a finger that keeps still leaves no points. */
function pitchOver(path, t0, t1) {
  const xs = [];
  let k = 0;
  for (let t = t0; t <= t1; t += 10) {
    while (k + 1 < path.length && path[k + 1].t <= t) k++;
    xs.push(path[k].m);
  }
  return median(xs);
}
/** Where a note was settled: its last moments, without the finger rolling off the glass. */
const settled = (seg) => pitchOver(seg.path, Math.max(seg.from, seg.end - 330), Math.max(seg.from + 20, seg.end - 50));

/** In a tune: a finger that has rested on the note wanted and slides on, without lifting, has played it. */
function shift(st, t, m) {
  const n = !line.done && line.notes[line.i], g = st.seg;
  if (!n || g.open) return;
  if (Math.abs(m - n.ref) <= 0.8) { g.there = true; return; }
  if (!g.there) return;
  g.there = false;
  for (let j = g.path.length - 2, i; j >= 0; j--) { // the last place where it kept still
    for (i = j; i > 0 && Math.abs(g.path[i - 1].m - g.path[j].m) < 0.1; i--);
    if (g.path[j + 1].t - g.path[i].t < 150) continue;
    const at = pitchOver(g.path, g.path[i].t, g.path[j + 1].t);
    if (Math.abs(at - n.ref) * 100 > WRONG_CENTS) return;
    g.end = t;
    st.seg = { fresh: true, serial, from: t, end: t, open: false, path: [{ t, m }] };
    st.segs.push(st.seg);
    tuneNote(g, at);
    return;
  }
}

/** All fingers have left a string: was it an answer? */
function lifted(si, segs) {
  if (!target || target.done) return;
  const seg = segs.filter((g) => g.fresh && !g.open && g.end - g.from >= 200).pop(); // not a brush, nor an open string
  if (!seg) return;
  const m = settled(seg);
  if (seg.serial !== target.n) { // down since before this note was shown: an answer only if it has moved since
    const then = seg.path.filter((p) => p.t <= target.at).pop();
    if (!then || Math.abs(m - then.m) < 0.3) return;
  }
  answer(m, si);
}

/* ---------- drawing ---------- */

const PEARL = 'rgba(240,225,200,';
const MARK = { want: '#79d796', good: '#79d796', near: '#f0c04e', bad: '#ff8a70' };

function repaint() {
  if (dirty) return;
  dirty = true;
  requestAnimationFrame(draw);
}

function draw() {
  dirty = false;
  if (!cx || !W) return;
  const v = view(), on = shown(), cw = colW(), guide = S.guides[S.mode], inTune = S.mode === 'tune';
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cx.clearRect(0, 0, W, H);
  cx.save();
  cx.beginPath(); cx.roundRect(0, 0, W, H, 14); cx.clip();
  cx.textBaseline = 'middle';

  // the head, and the ebony below the nut
  cx.fillStyle = '#4a3325'; cx.fillRect(0, 0, W, NUT);
  const wood = cx.createLinearGradient(0, 0, W, 0);
  wood.addColorStop(0, '#1b1310'); wood.addColorStop(0.5, '#2a1f1a'); wood.addColorStop(1, '#1b1310');
  cx.fillStyle = wood; cx.fillRect(0, NUT, W, H - NUT);
  if (v.from === 0) { cx.fillStyle = '#e9dcc4'; cx.fillRect(0, NUT - 5, W, 5); }
  else { // the lower part of the string is out of view
    cx.strokeStyle = PEARL + '.45)'; cx.lineWidth = 1.5; cx.beginPath();
    for (let x = 0, k = 0; x <= W + 8; x += 8, k++) cx.lineTo(x, NUT - 3 + (k % 2 ? 3 : -3));
    cx.stroke();
  }

  if (guide !== 'none') {
    // the body's shoulders, either side of the fingerboard
    if (SHOULDER < v.to) {
      const y = SHOULDER > v.from ? yOf(SHOULDER) : NUT, r = SHOULDER > v.from ? 16 : 0;
      cx.fillStyle = '#b9793f';
      cx.beginPath(); cx.moveTo(0, y); cx.quadraticCurveTo(5, y + 2, 6, y + r); cx.lineTo(6, H); cx.lineTo(0, H); cx.fill();
      cx.beginPath(); cx.moveTo(W, y); cx.quadraticCurveTo(W - 5, y + 2, W - 6, y + r); cx.lineTo(W - 6, H); cx.lineTo(W, H); cx.fill();
    }
    cx.fillStyle = PEARL + '.55)';
    for (const s of HARMONICS) {
      if (s < v.from || s > v.to) continue;
      const xs = on.length > 1 ? on.slice(1).map((_, i) => (i + 1) * cw) : [cw * 0.2];
      for (const x of xs) { cx.beginPath(); cx.arc(x, yOf(s), s === 12 ? 4.5 : 3, 0, 7); cx.fill(); }
    }
  }
  if (guide === 'lines') {
    cx.font = '11px system-ui, sans-serif';
    for (const si of on) {
      const x = xOf(si);
      for (let s = Math.max(1, Math.ceil(v.from)); s <= v.to; s++) {
        const midi = STRINGS[si].midi + s;
        const sp = S.drone && !inTune ? inKey(midi) : spell(midi);
        const main = S.drone && !inTune ? (S.minor ? MINOR : MAJOR).includes(semisAbove(midi, S.tonic)) : sp.acc === 0;
        const y = yOf(S.drone ? pure(midi, tonicPc()) - STRINGS[si].midi : s);
        cx.strokeStyle = PEARL + (main ? '.42)' : '.15)'); cx.lineWidth = 1;
        cx.beginPath(); cx.moveTo(x - cw * 0.3, y); cx.lineTo(x + cw * 0.3, y); cx.stroke();
        if (main) { cx.fillStyle = PEARL + '.62)'; cx.textAlign = 'right'; cx.fillText(nameOf(sp, false), x - cw * 0.3 - 3, y); }
      }
    }
  }

  // strings, and their letters: the one to use is lit
  cx.textAlign = 'center';
  for (const si of on) {
    const x = xOf(si), st = strings[si], w = 1.6 + (3 - si) * 0.75;
    const wound = cx.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    wound.addColorStop(0, '#8d7a5c'); wound.addColorStop(0.5, st.voice ? '#fff6e0' : '#e4d5b6'); wound.addColorStop(1, '#8d7a5c');
    cx.fillStyle = wound;
    cx.fillRect(x - w / 2, 34, w, H - 34);
    const lit = target && target.string === si;
    cx.fillStyle = st.top?.open ? '#fff1dc' : lit ? '#c76a4a' : '#6b4d3a';
    cx.beginPath(); cx.arc(x, 18, 14, 0, 7); cx.fill();
    cx.fillStyle = st.top?.open ? '#4b2e24' : '#f7ead6';
    cx.font = '600 14px system-ui, sans-serif';
    cx.fillText(STRINGS[si].name, x, 18.5);
  }

  // after an answer: where it belongs, and where the finger was
  for (const k of marks) {
    if (!on.includes(k.string)) continue;
    const x = xOf(k.string), y = yOf(k.s);
    cx.strokeStyle = MARK[k.cls];
    if (k.s === 0) { cx.lineWidth = 3; cx.beginPath(); cx.arc(x, 18, 17, 0, 7); cx.stroke(); } // the open string
    else if (k.cls === 'want') { cx.lineWidth = 3; cx.beginPath(); cx.moveTo(x - cw * 0.36, y); cx.lineTo(x + cw * 0.36, y); cx.stroke(); }
    else { cx.lineWidth = 2.5; cx.beginPath(); cx.arc(x, y, 13, 0, 7); cx.stroke(); }
  }

  // fingers, with a hairline that shows past the fingertip; one that isn't sounding is dim
  for (const f of fingers.values()) {
    if (f.open || !on.includes(f.si)) continue;
    const x = xOf(f.si), y = yOf(f.s), top = strings[f.si].top === f;
    cx.fillStyle = top ? 'rgba(232,140,104,.28)' : 'rgba(232,140,104,.12)';
    cx.beginPath(); cx.arc(x, y, 32, 0, 7); cx.fill();
    if (top) {
      cx.strokeStyle = 'rgba(255,190,160,.75)'; cx.lineWidth = 1;
      cx.beginPath(); cx.moveTo(Math.max(0, x - cw), y); cx.lineTo(Math.min(W, x + cw), y); cx.stroke();
    }
    cx.fillStyle = top ? '#ffb596' : 'rgba(232,140,104,.5)';
    cx.beginPath(); cx.arc(x, y, 5, 0, 7); cx.fill();
  }
  cx.restore();
}

/* ---------- options ---------- */

const keys = (minor) => Array.from({ length: 12 }, (_, pc) => [pc, tonicName(pc, minor)]);
/** A control to be made anew when another one changes what it should say. */
function remade(make) {
  let el = make();
  return { el, again: () => { const was = el; el = make(); was.replaceWith(el); } };
}

function openOptions() {
  const inTune = S.mode === 'tune';
  const redo = () => { save(); enter(true); };
  const retune = () => { line = null; redo(); };
  const key = remade(() => select([['any', 'Varies'], ...keys(tuneById(S.tune.id).minor)], S.tune.key, (v) => { S.tune.key = v === 'any' ? v : +v; retune(); }, 'Key'));
  const tonic = remade(() => select(keys(S.minor), S.tonic, (v) => { S.tonic = +v; redo(); }, 'Drone note'));
  openSheet('Fingerboard', h('div', {},
    inTune && field('Tune', select(TUNES.map((t) => [t.id, t.name]), S.tune.id, (v) => { S.tune.id = v; retune(); key.again(); }, 'Tune')),
    inTune && field('Key', key.el),
    field('Where', select(Object.entries(PLACES).map(([k, p]) => [k, p.label]), S.place, (v) => { S.place = v; retune(); }, 'Where on the strings')),
    !inTune && field('Strings', chips([3, 2, 1, 0].map((i) => [i, STRINGS[i].name]), shown(), (on) => { S.strings = STRINGS.map((_, i) => on.includes(i)); redo(); })),
    field('Clefs', chips([['bass', 'Bass'], ['tenor', 'Tenor'], ['treble', 'Treble']], clefsOn(), (on) => {
      for (const k in S.clefs) S.clefs[k] = on.includes(k);
      redo();
    })),
    field('Board', segmented([['lines', 'Notes'], ['marks', 'Marks'], ['none', 'Bare']], S.guides[S.mode], (v) => { S.guides[S.mode] = v; save(); repaint(); }, 'small')),
    !inTune && field('Drone', tonic.el,
      segmented([[false, 'Major'], [true, 'Minor']], S.minor, (v) => { S.minor = v; redo(); tonic.again(); }, 'small')),
  ));
}
