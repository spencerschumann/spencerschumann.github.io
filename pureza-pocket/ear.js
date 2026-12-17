// Ear: hear sharp from flat (to a few cents), name intervals, hear scale degrees over a drone.
import { h, segmented, openSheet, field, chips, icon } from './ui.js';
import { state, save, pushRecent } from './store.js';
import { hz, keyName } from './notes.js';
import { audio, playNote, Drone } from './audio.js';
import { rand, pick, signed } from './util.js';

const S = state.ear;
const PURE = { 0: 0, 3: 316, 4: 386, 5: 498, 7: 702, 8: 814, 9: 884, 12: 1200 };
const IV_LONG = { 0: 'Unison', 3: 'Minor 3rd', 4: 'Major 3rd', 5: 'Fourth', 7: 'Fifth', 8: 'Minor 6th', 9: 'Major 6th', 12: 'Octave' };
const IV_SHORT = ['Unison', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

let stage, promptEl, playBtn, answersEl, resultEl, statEl;
let trial = null;
let sounding = [];
const drone = new Drone();
let degKey = null; // { tonic, left }
let visible = false;

export function mount(el) {
  const seg = segmented([['tune', 'In tune'], ['intervals', 'Intervals'], ['degrees', 'Degrees']], S.mode, (m) => {
    S.mode = m; save(); begin();
  });
  playBtn = h('button', { class: 'big-play', onClick: onPlayButton });
  promptEl = h('div', { class: 'ear-prompt' });
  statEl = h('div', { class: 'ear-stat' });
  stage = h('div', { class: 'ear-stage' }, statEl, playBtn, promptEl,
    h('button', { class: 'icon ear-opt', 'aria-label': 'Ear options', onClick: openOptions }, icon('sliders')));
  resultEl = h('div', { class: 'ear-result' });
  answersEl = h('div', { class: 'answers' });
  el.append(seg, stage, resultEl, answersEl);
}

export function show() { visible = true; begin(); }
export function hide() { visible = false; silence(); drone.stop(); }

function silence() { sounding.forEach((n) => n.stop()); sounding = []; }

function begin() {
  silence();
  drone.stop();
  trial = null;
  degKey = null;
  resultEl.replaceChildren();
  newTrial(false);
}

function setPlayIcon(name, label) { playBtn.replaceChildren(icon(name, 34)); playBtn.setAttribute('aria-label', label); }

function onPlayButton() {
  if (trial && trial.answered) newTrial(true);
  else play();
}

/* ---------- trials ---------- */

function newTrial(autoplay) {
  silence();
  resultEl.replaceChildren();
  const mode = S.mode;
  if (mode === 'tune') {
    const T = S.tune;
    const sign = Math.random() < 0.5 ? -1 : 1;
    if (T.ctx === 'drone') {
      const iv = pick([0, 7, 12, 5, 4, 3, 9, 7, 12]);
      trial = { mode, sign, iv, tonic: rand(36, 45), d: T.cents };
    } else {
      trial = { mode, sign, base: rand(43, 64), d: T.cents };
    }
    renderAnswers([[-1, 'Flat'], [1, 'Sharp']]);
  } else if (mode === 'intervals') {
    const I = S.intervals;
    const iv = pick(I.set);
    const low = rand(40, 69 - iv);
    const dir = I.dir === 'mixed' ? pick(['up', 'down']) : I.dir;
    trial = { mode, iv, low, dir };
    renderAnswers([...I.set].sort((a, b) => a - b).map((v) => [v, IV_SHORT[v]]));
  } else {
    if (!degKey || degKey.left <= 0) degKey = { tonic: rand(36, 45), left: 12 };
    degKey.left--;
    const scale = S.degrees.minor ? MINOR : MAJOR;
    const deg = rand(0, 6);
    const up = 12 * (Math.random() < 0.5 ? 1 : 2);
    trial = { mode, deg, midi: degKey.tonic + up + scale[deg], tonic: degKey.tonic };
    if (trial.midi > 72) trial.midi -= 12;
    renderAnswers(scale.map((_, i) => [i, String(i + 1)]));
  }
  renderPrompt();
  setPlayIcon('play', 'Play');
  if (autoplay) play();
}

function play() {
  if (!trial) return;
  silence();
  const c = audio();
  const t = c.currentTime + 0.08;
  const N = (m, at, dur, lvl) => sounding.push(playNote(hz(m), at, dur, lvl));
  if (trial.mode === 'tune') {
    const dev = (trial.sign * trial.d) / 100;
    if (trial.iv != null) {
      N(trial.tonic, t, 3.4, 0.2);
      N(trial.tonic + PURE[trial.iv] / 100 + dev, t + 1.0, 2.4, 0.26);
    } else {
      N(trial.base, t, 1.0);
      N(trial.base + dev, t + 1.25, 1.0);
    }
  } else if (trial.mode === 'intervals') {
    const hi = trial.low + trial.iv;
    if (trial.dir === 'up') { N(trial.low, t, 0.8); N(hi, t + 0.9, 0.9); }
    else if (trial.dir === 'down') { N(hi, t, 0.8); N(trial.low, t + 0.9, 0.9); }
    else { N(trial.low, t, 1.6, 0.22); N(hi, t, 1.6, 0.22); }
  } else {
    drone.start(hz(trial.tonic));
    N(trial.midi, t + 0.7, 1.3);
  }
  setPlayIcon(trial.answered ? 'next' : 'replay', trial.answered ? 'Next' : 'Play again');
}

function answer(v, btn) {
  if (!trial || trial.answered) return;
  trial.answered = true;
  let ok, text;
  if (trial.mode === 'tune') {
    ok = v === trial.sign;
    staircase(ok);
    text = signed(trial.sign * Math.round(trial.d)) + '¢';
  } else if (trial.mode === 'intervals') {
    ok = v === trial.iv;
    text = IV_SHORT[trial.iv];
    pushRecent(S.intervals.recent, ok ? 1 : 0);
  } else {
    ok = v === trial.deg;
    text = String(trial.deg + 1);
    pushRecent(S.degrees.recent, ok ? 1 : 0);
  }
  save();
  btn.classList.add(ok ? 'right' : 'wrong');
  if (!ok) answersEl.querySelector(`[data-v="${trial.mode === 'tune' ? trial.sign : trial.mode === 'intervals' ? trial.iv : trial.deg}"]`)?.classList.add('right');
  resultEl.replaceChildren(h('span', { class: ok ? 'good' : 'bad' }, ok ? '✓' : '✗'), h('span', {}, text));
  renderPrompt();
  setPlayIcon('next', 'Next');
  if (ok) setTimeout(() => { if (trial && trial.answered && visible) newTrial(true); }, 900);
  else if (trial.mode !== 'tune') setTimeout(play, 350); // hear it again, now knowing
}

/** Two right in a row: finer. One wrong: coarser. The threshold is where it turns. */
function staircase(ok) {
  const T = S.tune;
  let dir = 0;
  if (ok) { T.run++; if (T.run >= 2) { T.run = 0; dir = -1; } }
  else { T.run = 0; dir = 1; }
  if (!dir) return;
  if (T.lastDir && dir !== T.lastDir) { T.revs.push(T.cents); if (T.revs.length > 10) T.revs.shift(); }
  T.lastDir = dir;
  T.cents = Math.max(1, Math.min(60, dir < 0 ? T.cents * 0.8 : T.cents * 1.3));
}

/* ---------- rendering ---------- */

function renderAnswers(items) {
  answersEl.className = 'answers n' + items.length;
  answersEl.replaceChildren(...items.map(([v, label]) => {
    const b = h('button', { class: 'ans', 'data-v': v, onClick: () => answer(v, b) }, label);
    return b;
  }));
}

function renderPrompt() {
  let text = '';
  if (trial.mode === 'tune') text = trial.iv != null ? IV_LONG[trial.iv] + ' over a drone' : 'Second note';
  else if (trial.mode === 'intervals') text = { up: 'Rising', down: 'Falling', together: 'Together' }[trial.dir];
  else text = keyName(trial.tonic % 12, S.degrees.minor);
  promptEl.textContent = text;
  statEl.replaceChildren(...stat());
}

function stat() {
  if (S.mode === 'tune') {
    const r = S.tune.revs.slice(-6);
    if (r.length < 4) return [];
    const th = Math.exp(r.reduce((a, x) => a + Math.log(x), 0) / r.length);
    return [h('span', { class: 'chip-stat', title: 'Smallest difference you hear reliably' }, '≈ ' + Math.round(th) + '¢')];
  }
  const rec = (S.mode === 'intervals' ? S.intervals : S.degrees).recent.slice(-20);
  if (rec.length < 5) return [];
  return [h('span', { class: 'chip-stat', title: 'Last ' + rec.length }, Math.round((100 * rec.reduce((a, b) => a + b, 0)) / rec.length) + '%')];
}

function openOptions() {
  let body;
  if (S.mode === 'tune') {
    body = h('div', {}, field('Against', segmented([['drone', 'A drone'], ['pair', 'A note']], S.tune.ctx, (v) => { S.tune.ctx = v; save(); begin(); }, 'small')));
  } else if (S.mode === 'intervals') {
    body = h('div', {},
      field('Intervals', chips(IV_SHORT.slice(1).map((l, i) => [i + 1, l]), S.intervals.set, (on) => { S.intervals.set = on; save(); begin(); })),
      field('Played', segmented([['up', 'Rising'], ['down', 'Falling'], ['mixed', 'Both'], ['together', 'Together']], S.intervals.dir, (v) => { S.intervals.dir = v; save(); begin(); }, 'small')));
  } else {
    body = h('div', {}, field('Scale', segmented([[false, 'Major'], [true, 'Minor']], S.degrees.minor, (v) => { S.degrees.minor = v; save(); begin(); }, 'small')));
  }
  openSheet('Ear', body);
}
