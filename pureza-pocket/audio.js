// Web Audio: a bowed-string voice, clicks, a drone, and the clock mapping
// between touch events (performance.now) and what is heard (AudioContext time).
import { median } from './util.js';

let ctx = null;
let rig = null;

/**
 * The output chain and the string's waveform, for a live or an offline context.
 * Tones pass through a cello-like body; clicks don't.
 */
export function buildRig(c) {
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.ratio.value = 12;
  const out = c.createGain();
  out.gain.value = 0.9;
  out.connect(limiter).connect(c.destination);

  const tone = c.createGain();
  let n = tone;
  const eq = (type, f, q, gain = 0) => {
    const b = c.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain;
    n = n.connect(b);
  };
  eq('peaking', 220, 1.4, 3); // the body's main resonance
  eq('peaking', 520, 0.9, 4); // and the range a phone's speaker still carries well
  eq('peaking', 1400, 1, -4);
  eq('lowpass', 2600, 0.5);
  n.connect(out);

  // A bowed string's sawtooth, a little rounded: enough harmonics that a low C still speaks on a small speaker.
  const N = 40, im = new Float32Array(N + 1);
  for (let k = 1; k <= N; k++) im[k] = 1 / k ** 1.05;
  return { out, tone, wave: c.createPeriodicWave(new Float32Array(N + 1), im) };
}

export function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    rig = buildRig(ctx);
  }
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

/** Whether a sound started now would be heard (browsers keep audio off until the first touch). */
export const canSound = () => !!ctx && ctx.state === 'running';

/** Let the audio hardware rest while the app is out of sight, and wake it on return: it takes a moment. */
export function rest() { ctx?.suspend(); }
export function wake() { ctx?.resume(); }
// The first touch may start sound, but only once it lifts. Start then, so that the next one is heard at once.
window.addEventListener('pointerup', () => audio(), { once: true });

/** Low notes get more level and high ones a little less, to sound about equally loud on a phone. */
export const trim = (f) => 10 ** (Math.max(-3, Math.min(5, f < 200 ? 3 * Math.log2(200 / f) : -1.5 * Math.log2(f / 200))) / 20);

function hold(param, t) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
  else { param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); }
}

/** An oscillator into its own gain, silent until told otherwise. */
export function string(c, r, freq) {
  const osc = c.createOscillator();
  osc.setPeriodicWave(r.wave);
  osc.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = 0;
  osc.connect(g).connect(r.tone);
  return { osc, g };
}

/** A sustained voice that follows a finger. */
export class Voice {
  constructor(f, level = 0.26) {
    this.c = audio();
    this.level = level;
    Object.assign(this, string(this.c, rig, f));
    this.osc.start();
    this.g.gain.setTargetAtTime(level * trim(f), this.c.currentTime, 0.02);
  }
  glide(f) {
    const t = this.c.currentTime;
    hold(this.osc.frequency, t);
    this.osc.frequency.setTargetAtTime(f, t, 0.008);
    hold(this.g.gain, t);
    this.g.gain.setTargetAtTime(this.level * trim(f), t, 0.03);
  }
  /** tail: how long it rings on, as a time constant in seconds. */
  release(tail = 0.05) {
    const t = this.c.currentTime;
    hold(this.g.gain, t);
    this.g.gain.setTargetAtTime(0, t, tail);
    this.osc.stop(t + tail * 8);
  }
}

/**
 * One note from `when` for `dur` seconds. bend: { to, at, over } slides it to another
 * frequency, starting `at` seconds in and taking `over` seconds. Returns { stop }.
 */
export function playNote(freq, when, dur, level = 0.24, bend = null) {
  const c = audio();
  const { osc, g } = string(c, rig, freq);
  if (bend) {
    osc.frequency.setValueAtTime(freq, when + bend.at);
    osc.frequency.exponentialRampToValueAtTime(bend.to, when + bend.at + bend.over);
  }
  g.gain.setValueAtTime(0, when);
  g.gain.setTargetAtTime(level * trim(freq), when, 0.03);
  g.gain.setTargetAtTime(0, when + dur, 0.07);
  osc.start(when);
  osc.stop(when + dur + 0.6);
  return {
    stop: () => {
      const t = c.currentTime;
      if (t < when) { osc.stop(); osc.disconnect(); return; }
      hold(g.gain, t);
      g.gain.setTargetAtTime(0, t, 0.03);
      osc.stop(t + 0.25);
    },
  };
}

/** A metronome click heard at `when`. */
export function click(when, accent = false, sub = false) {
  const c = audio();
  const osc = c.createOscillator();
  osc.frequency.value = accent ? 1760 : sub ? 1100 : 1320;
  const g = c.createGain();
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(sub ? 0.25 : accent ? 0.7 : 0.5, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  osc.connect(g).connect(rig.out);
  osc.start(when);
  osc.stop(when + 0.06);
  return { stop: () => osc.disconnect() };
}

/** A held tonic with its octave, to play or listen against. */
export class Drone {
  constructor() { this.parts = null; }
  start(freq) {
    const c = audio();
    if (this.parts) {
      for (const p of this.parts) { hold(p.osc.frequency, c.currentTime); p.osc.frequency.setTargetAtTime(freq * p.k, c.currentTime, 0.04); }
      return;
    }
    this.parts = Drone.LEVELS.map(([k, level]) => {
      const p = { k, ...string(c, rig, freq * k) };
      p.g.gain.setTargetAtTime(level, c.currentTime, 0.15);
      p.osc.start();
      return p;
    });
  }
  stop() {
    if (!this.parts) return;
    const t = audio().currentTime;
    for (const p of this.parts) { hold(p.g.gain, t); p.g.gain.setTargetAtTime(0, t, 0.1); p.osc.stop(t + 0.8); }
    this.parts = null;
  }
}
Drone.LEVELS = [[1, 0.13], [2, 0.09]];

/* ---------- clocks ---------- */

// Offset from performance time to the audio time being heard, sampled often; the median irons out jitter.
let samples = []; // { at (ms), d (s) }
function clockOffset() {
  const c = audio();
  const now = performance.now();
  const ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
  const d = ts && ts.performanceTime > 0
    ? ts.contextTime - ts.performanceTime / 1000
    : c.currentTime - now / 1000 - (c.outputLatency || c.baseLatency || 0);
  samples = samples.filter((s) => now - s.at < 3000).slice(-150);
  samples.push({ at: now, d });
  let m = median(samples.map((s) => s.d));
  const lately = samples.slice(-6);
  // The audio itself jumped (a dropout, or a pause): start afresh from where it is now.
  if (lately.length === 6 && (lately.every((s) => s.d - m > 0.015) || lately.every((s) => m - s.d > 0.015))) {
    samples = lately;
    m = median(samples.map((s) => s.d));
  }
  return m;
}

/**
 * Resolves to the context once sound is really coming out. A new or rested one says "running" up to
 * half a second before its clock moves, and nothing can be timed until it does.
 */
export async function ready() {
  const c = audio(), since = performance.now();
  const heard = () => (c.getOutputTimestamp ? c.getOutputTimestamp().contextTime : c.currentTime);
  const was = heard(), t0 = c.currentTime;
  while (heard() === was && c.currentTime - t0 < 0.3 && performance.now() - since < 2000) await new Promise((r) => { setTimeout(r, 10); });
  samples = [];
  return c;
}

/** The AudioContext time being heard at performance time `ms` (an event's timeStamp). */
export const perfToCtx = (ms) => ms / 1000 + clockOffset();

/** The AudioContext time being heard now. */
export const heardNow = () => perfToCtx(performance.now());

const MOTOR_MS = 20; // a phone's motor takes about this long to be felt
/** Vibrate so that it's felt when AudioContext time `t`, coming up shortly, is heard. Returns a timer id. */
export function vibrateAt(t, ms = 30) {
  if (!navigator.vibrate) return 0;
  return setTimeout(() => navigator.vibrate(ms), Math.max(0, (t - heardNow()) * 1000 - MOTOR_MS));
}
