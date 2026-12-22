// Notes, keys, tuning, and where notes lie on a cello string.
import { state } from './store.js';

/** Low to high. The screen shows them the other way round: the A string is on the player's left. */
export const STRINGS = [
  { name: 'C', midi: 36 },
  { name: 'G', midi: 43 },
  { name: 'D', midi: 50 },
  { name: 'A', midi: 57 },
];

const LETTERS = 'CDEFGAB';
export const MAJOR = [0, 2, 4, 5, 7, 9, 11];
export const MINOR = [0, 2, 3, 5, 7, 8, 10];

/** Pure (just) intervals above a tonic in cents, by semitone: what rings over a drone. The same as Pureza's. */
export const PURE = [0, 112, 204, 316, 386, 498, 590, 702, 814, 884, 996, 1088];

/** Pitch bands in cents, the same as Pureza's standard setting. */
export const GOOD_CENTS = 12;
export const OK_CENTS = 25;
export const centsClass = (c) => (Math.abs(c) <= GOOD_CENTS ? 'good' : Math.abs(c) <= OK_CENTS ? 'near' : 'bad');

/** Frequency of a (fractional) MIDI note at the chosen A4. */
export const hz = (m) => state.settings.a4 * 2 ** ((m - 69) / 12);

const mod = (n, d) => ((n % d) + d) % d;
/** Semitones (0–11) from a tonic up to a note. */
export const semisAbove = (midi, tonic) => mod(Math.round(midi) - tonic, 12);
/** A note tuned pure above a tonic, as a fractional MIDI number. */
export const pure = (midi, tonic) => { const iv = semisAbove(midi, tonic); return Math.round(midi) - iv + PURE[iv] / 100; };

/* ---------- the string ---------- */

export const STRING_MM = 690; // a full-size cello's vibrating length
/** How far along the string (0 = nut, 1 = bridge) a note `s` semitones above the open string is stopped. */
export const frac = (s) => 1 - 2 ** (-s / 12);
export const semis = (f) => -12 * Math.log2(1 - f);

/* ---------- names ---------- */

/**
 * Spell a MIDI note with a given letter (0 = C … 6 = B).
 * Returns { letter, acc (−2…2), octave, step } where step counts letters from C0 (C4 = 28).
 */
export function spellAs(midi, letter) {
  const m = Math.round(midi);
  let acc = mod(m - MAJOR[letter], 12);
  if (acc > 6) acc -= 12;
  const octave = Math.floor((m - acc) / 12) - 1;
  return { letter, acc, octave, step: letter + 7 * octave };
}

/** Spell with sharps or flats for the black keys. */
export function spell(midi, preferFlat = false) {
  const pc = mod(Math.round(midi), 12);
  let li = MAJOR.indexOf(pc);
  if (li < 0) li = preferFlat ? MAJOR.indexOf(pc + 1) : MAJOR.indexOf(pc - 1);
  return spellAs(midi, li);
}

const ACC = { '-2': '♭♭', '-1': '♭', 0: '', 1: '♯', 2: '♯♯' }; // phones may lack the signs for the double ones
export const nameOf = (sp, withOctave = true) => LETTERS[sp.letter] + ACC[sp.acc] + (withOctave ? sp.octave : '');

/** Tonic spellings for the twelve keys (minor uses sharps for C♯, F♯, G♯). */
export function tonicSpelling(pc, minor) {
  const major = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
  const minorFix = { 1: [0, 1], 6: [3, 1], 8: [4, 1] };
  const [letter, acc] = (minor && minorFix[pc]) || major[pc];
  return { letter, acc };
}

export const tonicName = (pc, minor) => { const t = tonicSpelling(pc, minor); return LETTERS[t.letter] + ACC[t.acc]; };
export const keyName = (pc, minor) => tonicName(pc, minor) + (minor ? ' minor' : ' major');

/** Sharps (positive) or flats (negative) in a key's signature. */
export function fifthsOf(pc, minor) {
  const t = tonicSpelling(pc, minor);
  return [0, 2, 4, -1, 1, 3, 5][t.letter] + 7 * t.acc - (minor ? 3 : 0);
}
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
/** The accidental a signature puts on each letter (C … B), and the letters in the order written. */
export function signature(fifths) {
  const order = fifths > 0 ? SHARP_ORDER.slice(0, fifths) : [...SHARP_ORDER].reverse().slice(0, -fifths);
  const accs = [0, 0, 0, 0, 0, 0, 0];
  for (const l of order) accs[l] = Math.sign(fifths);
  return { accs, order };
}
