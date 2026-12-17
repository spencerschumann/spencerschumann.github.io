// Everything is kept in one localStorage entry on this origin.
const KEY = 'pureza-pocket';

const DEFAULTS = {
  tab: 'board',
  settings: { a4: 440, haptics: true, tapOffsetMs: 0 },
  board: {
    mode: 'read',
    guides: { free: 'lines', read: 'marks', ear: 'marks', drone: 'marks' },
    strings: [true, true, true, true],
    range: 12,
    clefs: { bass: true, tenor: true, treble: false },
    tonic: 2,
    minor: false,
    notes: {}, // "string:semitone" -> running average of |cents| error
    recent: { read: [], ear: [], drone: [] },
  },
  rhythm: {
    mode: 'read', level: 2, meter: '4/4', bpm: 80, click: 'beats', bars: 2, silent: 2,
    recent: { read: [], echo: [], pulse: [] },
  },
  ear: {
    mode: 'tune',
    tune: { ctx: 'drone', cents: 30, run: 0, lastDir: 0, revs: [] },
    intervals: { set: [3, 4, 5, 7, 8, 9, 12], dir: 'up', recent: [] },
    degrees: { minor: false, recent: [] },
  },
};

/** Defaults filled in under what was stored; stored keys the defaults don't know are kept. */
function merge(d, s) {
  if (Array.isArray(d)) return Array.isArray(s) ? s : d;
  if (d && typeof d === 'object') {
    const o = s && typeof s === 'object' && !Array.isArray(s) ? { ...s } : {};
    for (const k in d) o[k] = merge(d[k], o[k]);
    return o;
  }
  return s === undefined || s === null ? d : s;
}

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

export const state = merge(DEFAULTS, load());

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* full or private mode */ }
}

/** Clear scores and progress, keeping settings. */
export function resetProgress() {
  localStorage.setItem(KEY, JSON.stringify({ settings: state.settings }));
}

export function pushRecent(arr, v, n = 40) {
  arr.push(v);
  if (arr.length > n) arr.splice(0, arr.length - n);
}
