// Everything is kept in one localStorage entry on this origin.
const KEY = 'pureza-pocket';

const DEFAULTS = {
  tab: 'board',
  settings: {
    a4: 440,
    haptics: true,
    tap: null, // { ms } once the phone's tap lag has been measured
  },
  board: {
    mode: 'read', // free | read | match | tune
    drone: false,
    tonic: 2,
    minor: false,
    guides: { free: 'lines', read: 'marks', match: 'marks', tune: 'marks' },
    strings: [true, true, true, true], // C G D A
    place: 'neck',
    clefs: { bass: true, tenor: true, treble: false },
    tune: { id: 'ode', key: 'any' },
    seen: false, // the first answer has been given
    notes: {}, // "string:semitone" -> running average of cents off
    recent: { read: [], match: [] },
  },
  rhythm: {
    mode: 'read', level: 2, meter: '4/4', bpm: 80, click: 'beats', bars: 2, silent: 2,
    recent: { read: [], echo: [], pulse: [] },
  },
  ear: {
    mode: 'tune',
    tune: { ctx: 'drone', wide: false, cents: 30, run: 0, lastDir: 0, revs: [] },
    intervals: { set: [3, 4, 5, 7, 8, 9, 12], dir: 'up', recent: [] },
    degrees: { minor: false, recent: [] },
  },
};

/** Defaults filled in under what was stored; stored keys the defaults don't know are kept. */
function merge(d, s) {
  if (Array.isArray(d)) return Array.isArray(s) ? s : structuredClone(d);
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
if (!DEFAULTS.board.guides[state.board.mode]) state.board.mode = 'match'; // 1.0 had 'ear' and 'drone'

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* full or private mode */ }
}

/** Clear scores and what has been learned about the player; every setting stays. */
export function resetProgress() {
  const { board, rhythm, ear } = state, d = DEFAULTS;
  board.notes = {};
  board.recent = structuredClone(d.board.recent);
  rhythm.recent = structuredClone(d.rhythm.recent);
  Object.assign(ear.tune, structuredClone(d.ear.tune), { ctx: ear.tune.ctx, wide: ear.tune.wide });
  ear.intervals.recent = [];
  ear.degrees.recent = [];
  save();
}

export function pushRecent(arr, v, n = 40) {
  arr.push(v);
  if (arr.length > n) arr.splice(0, arr.length - n);
}
