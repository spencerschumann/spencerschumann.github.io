// Web Audio: a bowed-string-like voice, clicks, a drone, and the clock mapping
// between touch events (performance.now) and what is heard (AudioContext time).

let ctx = null;
let master = null;
let wave = null;

export function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 12;
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(limiter).connect(ctx.destination);
    // Harmonics of a bowed string, rounded off: strong low partials, steady roll-off.
    const amps = [0, 1, 0.72, 0.55, 0.5, 0.38, 0.3, 0.22, 0.2, 0.15, 0.12, 0.1, 0.08, 0.065, 0.05, 0.04, 0.03];
    wave = ctx.createPeriodicWave(new Float32Array(amps.length), Float32Array.from(amps));
  }
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

function hold(param, t) {
  if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
  else { param.cancelScheduledValues(t); param.setValueAtTime(param.value, t); }
}

function toneChain(c, level, cutoff = 2800) {
  const osc = c.createOscillator();
  osc.setPeriodicWave(wave);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.Q.value = 0.5;
  const body = c.createBiquadFilter();
  body.type = 'peaking';
  body.frequency.value = 230;
  body.gain.value = 4;
  const g = c.createGain();
  g.gain.value = 0;
  osc.connect(body).connect(lp).connect(g).connect(master);
  return { osc, g, level };
}

/** A sustained voice that follows a finger. */
export class Voice {
  constructor(level = 0.3) {
    this.c = audio();
    Object.assign(this, toneChain(this.c, level));
    this.osc.start();
  }
  start(f) {
    const t = this.c.currentTime;
    this.osc.frequency.setValueAtTime(f, t);
    hold(this.g.gain, t);
    this.g.gain.setTargetAtTime(this.level, t, 0.025);
  }
  glide(f) {
    const t = this.c.currentTime;
    hold(this.osc.frequency, t);
    this.osc.frequency.setTargetAtTime(f, t, 0.008);
  }
  release() {
    const t = this.c.currentTime;
    hold(this.g.gain, t);
    this.g.gain.setTargetAtTime(0, t, 0.06);
    const o = this.osc;
    setTimeout(() => { try { o.stop(); } catch { /* stopped */ } o.disconnect(); }, 700);
  }
}

/** One note: `freq` (or a function of time is not needed) from `when` for `dur` seconds. */
export function playNote(freq, when, dur, level = 0.28) {
  const c = audio();
  const { osc, g } = toneChain(c, level);
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, when);
  g.gain.setTargetAtTime(level, when, 0.03);
  g.gain.setTargetAtTime(0, when + dur, 0.07);
  osc.start(when);
  osc.stop(when + dur + 0.6);
  return { stop: () => { try { hold(g.gain, c.currentTime); g.gain.setTargetAtTime(0, c.currentTime, 0.03); osc.stop(c.currentTime + 0.2); } catch { /* done */ } } };
}

/** A metronome click heard at `when`. */
export function click(when, accent = false, sub = false) {
  const c = audio();
  const osc = c.createOscillator();
  osc.frequency.value = accent ? 1760 : sub ? 1100 : 1320;
  const g = c.createGain();
  const peak = sub ? 0.25 : accent ? 0.7 : 0.5;
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(peak, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  osc.connect(g).connect(master);
  osc.start(when);
  osc.stop(when + 0.06);
  return { stop: () => { try { osc.stop(); } catch { /* done */ } } };
}

/** A soft held tonic (with its octave) to play or listen against. */
export class Drone {
  constructor() { this.parts = null; }
  start(freq) {
    const c = audio();
    if (this.parts) return this.set(freq);
    this.parts = [[1, 0.16], [2, 0.06]].map(([k, level]) => {
      const p = toneChain(c, level, 1300);
      p.k = k;
      p.osc.frequency.value = freq * k;
      p.g.gain.setTargetAtTime(level, c.currentTime, 0.15);
      p.osc.start();
      return p;
    });
  }
  set(freq) {
    if (!this.parts) return;
    const t = audio().currentTime;
    for (const p of this.parts) { hold(p.osc.frequency, t); p.osc.frequency.setTargetAtTime(freq * p.k, t, 0.05); }
  }
  stop() {
    if (!this.parts) return;
    const t = audio().currentTime;
    for (const p of this.parts) {
      hold(p.g.gain, t);
      p.g.gain.setTargetAtTime(0, t, 0.12);
      p.osc.stop(t + 0.8);
    }
    this.parts = null;
  }
}

/** The AudioContext time being heard at performance time `ms` (event.timeStamp). */
export function perfToCtx(ms) {
  const c = audio();
  const ts = c.getOutputTimestamp ? c.getOutputTimestamp() : null;
  if (ts && ts.performanceTime > 0) return ts.contextTime + (ms - ts.performanceTime) / 1000;
  return c.currentTime - (performance.now() - ms) / 1000 - (c.outputLatency || c.baseLatency || 0);
}

/** The AudioContext time being heard now. */
export const heardNow = () => perfToCtx(performance.now());

/** Vibrate (if allowed) when AudioContext time `t` is heard. Returns a timer id. */
export function vibrateAt(t, ms = 30) {
  if (!navigator.vibrate) return 0;
  const delay = (t - heardNow()) * 1000;
  return setTimeout(() => navigator.vibrate(ms), Math.max(0, delay));
}
