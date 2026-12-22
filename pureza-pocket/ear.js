// Ear: hear sharp from flat (to a few cents), name intervals, hear scale degrees over a drone.
import { h, segmented, openSheet, field, chips, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import { hz, keyName, MAJOR, MINOR, PURE } from './notes.js';
import { audio, playNote, Drone } from './audio.js';
import { rand, pick } from './util.js';

const S = state.ear;
const IV_LONG = { 0: 'Unison', 3: 'Minor 3rd', 4: 'Major 3rd', 5: 'Fourth', 7: 'Fifth', 8: 'Minor 6th', 9: 'Major 6th', 12: 'Octave' };
const IV_SHORT = ['Unison', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'];
const PERFECT = [0, 5, 7, 7, 12, 12], WIDE = [0, 3, 4, 5, 7, 8, 9, 12];

let promptEl, playBtn, answersEl, resultEl, statEl;
let trial = null, sounding = [], timer = 0, visible = false;
let key = null; // Degrees: { tonic, left }
const drone = new Drone();

export function mount(el) {
  playBtn = h('button', { class: 'big-play', onClick: () => (trial.answered ? newTrial(true) : play()) });
  promptEl = h('div', { class: 'ear-prompt' });
  statEl = h('div', { class: 'ear-stat' });
  resultEl = h('div', { class: 'ear-result' });
  answersEl = h('div', { class: 'answers' });
  el.append(
    h('div', { class: 'row' },
      segmented([['tune', 'In tune'], ['intervals', 'Intervals'], ['degrees', 'Degrees']], S.mode, (m) => { S.mode = m; save(); begin(); }),
      h('button', { class: 'icon', 'aria-label': 'Ear options', onClick: openOptions }, icon('sliders'))),
    h('div', { class: 'ear-stage' }, statEl, playBtn, promptEl), resultEl, answersEl);
}

export function show() { visible = true; begin(); }
export function hide() { visible = false; clearTimeout(timer); silence(); drone.stop(); }

function silence() { sounding.forEach((n) => n.stop()); sounding = []; }
function begin() { drone.stop(); key = null; newTrial(false); }

/* ---------- trials ---------- */

function newTrial(autoplay) {
  clearTimeout(timer);
  silence();
  const mode = S.mode;
  let items;
  if (mode === 'tune') {
    const T = S.tune, d = T.cents * (Math.random() < 0.5 ? -1 : 1);
    trial = T.ctx === 'drone'
      ? { right: Math.sign(d), d, iv: pick(T.wide ? WIDE : PERFECT), tonic: rand(41, 50) }
      : { right: Math.sign(d), d, iv: null, tonic: rand(45, 64) };
    items = [[-1, 'Flat'], [1, 'Sharp']];
  } else if (mode === 'intervals') {
    const I = S.intervals, iv = pick(I.set);
    trial = { right: iv, low: rand(43, 69 - iv), dir: I.dir === 'mixed' ? pick(['up', 'down']) : I.dir };
    items = [...I.set].sort((a, b) => a - b).map((v) => [v, IV_SHORT[v]]);
  } else {
    if (!key || key.left <= 0) key = { tonic: rand(38, 47), left: 12 };
    key.left--;
    const scale = S.degrees.minor ? MINOR : MAJOR, deg = rand(0, 6);
    const oct = key.tonic + 24 + scale[deg] <= 72 ? pick([12, 24]) : 12;
    trial = { right: deg, tonic: key.tonic, midi: key.tonic + oct + PURE[scale[deg]] / 100 };
    items = scale.map((_, i) => [i, String(i + 1)]);
  }
  answersEl.className = 'answers n' + items.length;
  answersEl.replaceChildren(...items.map(([v, label]) => {
    const b = h('button', { class: 'ans', 'data-v': v, onClick: () => answer(v, b) }, label);
    return b;
  }));
  resultEl.replaceChildren();
  promptEl.textContent = mode === 'tune' ? (trial.iv == null ? 'Second note' : IV_LONG[trial.iv] + ' over a drone')
    : mode === 'intervals' ? { up: 'Rising', down: 'Falling', together: 'Together' }[trial.dir]
      : keyName(trial.tonic % 12, S.degrees.minor);
  statEl.textContent = stat();
  setPlay('play', 'Play');
  if (autoplay) play();
}

function setPlay(name, label) { playBtn.replaceChildren(icon(name, 34)); playBtn.setAttribute('aria-label', label); }

function play() {
  clearTimeout(timer);
  silence();
  trial.played = true;
  const t = audio().currentTime + 0.08;
  const note = (m, at, dur, level, bend) => sounding.push(playNote(hz(m), at, dur, level, bend));
  if (S.mode === 'tune') {
    const pair = trial.iv == null, inTune = trial.tonic + (pair ? 0 : trial.iv === 12 ? 12 : PURE[trial.iv] / 100);
    // Once answered, the note slides into tune, so the difference can be heard.
    const bend = trial.answered ? { to: hz(inTune), at: 0.7, over: 0.6 } : null;
    const dur = trial.answered ? 2.6 : pair ? 1.1 : 2.2;
    note(trial.tonic, t, pair ? 1.0 : dur + 0.9, 0.2);
    note(inTune + trial.d / 100, t + (pair ? 1.2 : 0.8), dur, 0.22, bend);
  } else if (S.mode === 'intervals') {
    const lo = trial.low, hi = lo + trial.right;
    if (trial.dir === 'together') { note(lo, t, 1.6, 0.18); note(hi, t, 1.6, 0.18); }
    else { const [a, b] = trial.dir === 'up' ? [lo, hi] : [hi, lo]; note(a, t, 0.8); note(b, t + 0.9, 0.9); }
  } else {
    drone.start(hz(trial.tonic));
    note(trial.midi, t + 0.6, 1.3);
  }
  if (!trial.answered) setPlay('replay', 'Play again');
}

function answer(v, btn) {
  if (trial.answered) return;
  if (!trial.played) return play(); // nothing heard yet
  const ok = v === trial.right;
  trial.answered = true;
  let text;
  if (S.mode === 'tune') {
    staircase(ok);
    text = `${Math.max(1, Math.round(Math.abs(trial.d)))}¢ ${trial.d > 0 ? 'sharp' : 'flat'}`;
  } else {
    pushRecent(S[S.mode].recent, ok ? 1 : 0);
    text = S.mode === 'intervals' ? IV_LONG[trial.right] || IV_SHORT[trial.right] : String(trial.right + 1);
  }
  save();
  btn.classList.add(ok ? 'right' : 'wrong');
  if (!ok) answersEl.querySelector(`[data-v="${trial.right}"]`)?.classList.add('right');
  resultEl.replaceChildren(h('span', { class: ok ? 'good' : 'bad' }, ok ? '✓' : '✗'), h('span', {}, text));
  statEl.textContent = stat();
  setPlay('next', 'Next');
  // Right: on to the next. Wrong: hear it again, now knowing.
  timer = ok ? setTimeout(() => { if (visible) newTrial(true); }, 900) : setTimeout(play, 350);
}

/** Two right in a row: finer. One wrong: coarser. The limit is where it turns. */
function staircase(ok) {
  const T = S.tune;
  let dir = 0;
  if (!ok) { T.run = 0; dir = 1; } else if (++T.run >= 2) { T.run = 0; dir = -1; }
  if (!dir) return;
  if (T.lastDir && dir !== T.lastDir) pushRecent(T.revs, T.cents, 10);
  T.lastDir = dir;
  T.cents = Math.max(1, Math.min(60, T.cents * (dir < 0 ? 0.8 : 1.3)));
}

function stat() {
  if (S.mode === 'tune') {
    const r = S.tune.revs.slice(-6);
    return r.length < 4 ? '' : 'Your limit ' + Math.max(1, Math.round(Math.exp(r.reduce((a, x) => a + Math.log(x), 0) / r.length))) + '¢';
  }
  const r = S[S.mode].recent.slice(-20);
  return r.length < 5 ? '' : `Last ${r.length}: ${Math.round((100 * r.reduce((a, b) => a + b, 0)) / r.length)}%`;
}

function openOptions() {
  const redo = () => { save(); begin(); };
  openSheet('Ear', h('div', {},
    S.mode === 'tune' && field('Against', segmented([['drone', 'A drone'], ['pair', 'A note']], S.tune.ctx, (v) => { S.tune.ctx = v; redo(); }, 'small')),
    S.mode === 'tune' && field('Drone intervals', segmented([[false, 'Perfect'], [true, 'With 3rds, 6ths']], S.tune.wide, (v) => { S.tune.wide = v; redo(); }, 'small')),
    S.mode === 'intervals' && field('Intervals', chips(IV_SHORT.slice(1).map((l, i) => [i + 1, l]), S.intervals.set, (on) => { S.intervals.set = on; redo(); })),
    S.mode === 'intervals' && field('Played', segmented([['up', 'Rising'], ['down', 'Falling'], ['mixed', 'Both'], ['together', 'Together']], S.intervals.dir, (v) => { S.intervals.dir = v; redo(); }, 'small')),
    S.mode === 'degrees' && field('Scale', segmented([[false, 'Major'], [true, 'Minor']], S.degrees.minor, (v) => { S.degrees.minor = v; redo(); }, 'small')),
  ));
}
