export const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Pick from `arr` with probability proportional to `weight(item)`. */
export function pickWeighted(arr, weight) {
  const ws = arr.map(weight);
  let r = Math.random() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < arr.length; i++) if ((r -= ws[i]) <= 0) return arr[i];
  return arr[arr.length - 1];
}

export function median(xs) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Signed number with a real minus sign: +12, −8, 0. */
export const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);

/** 1 within `good`, falling in a line to 0 at twice `ok`: the credit Pureza gives. */
export const credit = (err, good, ok) => { const a = Math.abs(err); return a <= good ? 1 : Math.max(0, 1 - (a - good) / (2 * ok - good)); };

/**
 * For a surface to play on: its touches are not gestures, except on its buttons. Otherwise a finger that lifts
 * while sliding counts as a fling, and the browser takes the next tap, wherever it lands, for stopping it: no click.
 */
export const noGestures = (el) => el.addEventListener('touchstart', (e) => { if (!e.target.closest('button')) e.preventDefault(); }, { passive: false });

let lock = null;
/** Keep the screen on while something runs (no-op where unsupported). */
export async function keepAwake(on) {
  try {
    if (on && !lock && 'wakeLock' in navigator) lock = await navigator.wakeLock.request('screen');
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { lock = null; }
}
