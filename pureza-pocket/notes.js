import { state } from './store.js';

export const STRINGS = [
  { name: 'C', midi: 36 },
  { name: 'G', midi: 43 },
  { name: 'D', midi: 50 },
  { name: 'A', midi: 57 },
];

const LETTERS = 'CDEFGAB';
const PCS = [0, 2, 4, 5, 7, 9, 11];

/** Frequency of a (fractional) MIDI note at the chosen A4. */
export const hz = (m) => state.settings.a4 * 2 ** ((m - 69) / 12);

/**
 * Spell a MIDI note with a given letter (0 = C … 6 = B).
 * Returns { letter, acc (−2…2), octave, step } where step counts letters from C−1.
 */
export function spellAs(midi, letter) {
  const m = Math.round(midi);
  let acc = (((m % 12) - PCS[letter]) % 12 + 12) % 12;
  if (acc > 6) acc -= 12;
  const octave = Math.floor((m - acc) / 12) - 1;
  return { letter, acc, octave, step: letter + 7 * octave };
}

/** Spell with sharps or flats for the black keys. */
export function spell(midi, preferFlat = false) {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  let li = PCS.indexOf(pc);
  if (li < 0) li = preferFlat ? PCS.indexOf(pc + 1) : PCS.indexOf(pc - 1);
  return spellAs(midi, li);
}

const ACC = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };
export const nameOf = (sp, withOctave = true) =>
  LETTERS[sp.letter] + ACC[sp.acc] + (withOctave ? sp.octave : '');

/** Tonic spellings for the twelve keys (major; minor uses sharps for C♯, F♯, G♯). */
export function tonicSpelling(pc, minor) {
  const major = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
  const minorFix = { 1: [0, 1], 6: [3, 1], 8: [4, 1] };
  const [letter, acc] = (minor && minorFix[pc]) || major[pc];
  return { letter, acc };
}

export const keyName = (pc, minor) => {
  const t = tonicSpelling(pc, minor);
  return LETTERS[t.letter] + ACC[t.acc] + (minor ? ' minor' : ' major');
};
