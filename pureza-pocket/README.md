# Pureza Pocket

A phone companion to Pureza for practicing cello away from the cello. A static PWA with no build step: plain ES modules served as they are.

- **Fingerboard**: the strings as the player sees them (A on the left, the nut at the top) with true cello proportions, so the semitones get closer together going up. Press and slide for a continuous pitch; the finger nearest the bridge sounds; above the nut is the open string.
  - *Free*: the note and how many cents off.
  - *Read*: a note on a staff and a string to find it on. Lifting the finger answers. You get the cents off and the millimeters on a real 690 mm string; a miss plays the right pitch, and the note stays until it's found. The first try is the one that counts.
  - *Match*: the same, from hearing the note.
  - *Tune*: a line of a known tune in changing keys, one note after another, by lifting or by shifting. Nothing is said about cents until the end of the line, which then names what the hand did: "Drifts sharp by 35¢", "All 15¢ flat", or the worst note.
  - *Drone*: a tonic to play over, in every mode. Notes are then judged against pure intervals.
  - Options: region of the strings, strings, clefs, and what the board shows (notes, the harmonics as marks, or nothing).
- **Rhythm**: press at the start of each note and lift at its end, as with a bow.
  - *Read*: tap a generated rhythm; seven levels in 4/4, 3/4 and 6/8. Results mark each note and name the one thing to fix: "Entries after rests 80 ms late".
  - *Echo*: hear the rhythm, then tap it back.
  - *Pulse*: the click drops out for some bars; see what tempo you kept, and how far off you came back.
  - The first Start measures the phone's lag, so that late means late.
- **Ear**
  - *In tune*: flat or sharp, over a drone or after another note. It gets finer until it finds the smallest difference you hear. A miss slides into tune.
  - *Intervals*, and *Degrees* of the scale over a drone.

Pitch is graded like Pureza's standard setting (good within 12¢, close within 25¢), rhythm like its strict one (40 and 80 ms).

## Screen priorities

- **Fingerboard**: primary task is finding notes. Primary: the prompt and the board. Secondary: mode, drone, options.
- **Rhythm**: primary task is tapping a rhythm in time. Primary: the notation, Start and the pad. Secondary: tempo, level, meter, options.
- **Ear**: primary task is answering what you heard. Primary: play and the answers. Secondary: options.
- **Settings** (the gear): A4, vibrate on the beat, tap lag, clear scores.

## Data

One localStorage entry, `pureza-pocket`, on the origin the app is served from: settings, scores and an average error for each note. No cookies, no server.

## Development

Serve this folder with any static server. From `cello-trainer`, use launch config `pocket` (`npx vite ../spencerschumann.github.io/pureza-pocket --port 5180 --strictPort`). The service worker registers only off localhost.

| File | |
| --- | --- |
| `notes.js`, `tunes.js`, `patterns.js`, `timing.js` | Music and scoring, no screen: pitches and spelling, tunes, rhythms, what the taps show |
| `audio.js` | Sound, and the clock between what is heard and what is touched |
| `notation.js`, `glyphs.js` | Engraving; glyphs from the Bravura font (SIL Open Font License) |
| `fingerboard.js`, `rhythm.js`, `ear.js` | One screen each |
| `app.js`, `ui.js`, `store.js`, `sw.js` | Shell, controls, storage, offline copy |

Tests: `node tests/all.mjs`, about a minute (Node 22 or later). They drive the app with real touches, each in a Chrome of its own; `node tests/logic.mjs` needs no browser.

Release: bump `VERSION` in both `sw.js` and `app.js`, add any new file to the list in `sw.js`, then commit and push to `master`. Phones download it in the background and switch when the app is next out of sight.
