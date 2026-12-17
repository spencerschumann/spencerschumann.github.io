# Pureza Pocket

A phone companion to Pureza for practicing cello away from the cello. A static PWA with no build step: plain ES modules served as they are.

- **Fingerboard**: four strings with true cello proportions (the semitones get closer together going up). Touch and slide to sound a continuous pitch.
  - *Free*: shows the note and how many cents off.
  - *Read*: a note on a staff (bass, tenor or treble clef) and a string; find it, then lift. You get the cents off and the millimeters on a real 690 mm string.
  - *Ear*: hear the note, then find it.
  - *Drone*: find scale degrees over a tonic drone, judged against pure intervals.
  - The guides button cycles through Lines, Marks (the 4th, 5th and octave) and Bare.
- **Rhythm**: press at the start of each note and lift at its end, as with a bow.
  - *Read*: tap a generated rhythm. There are 6 levels in 4/4, 3/4 and 6/8.
  - *Echo*: hear the rhythm, then tap it back.
  - *Pulse*: the click drops out for a bar or more; see whether you held the tempo.
  - Results color each note and name the one thing to fix, for example "Entries after rests late by 60 ms".
- **Ear**:
  - *In tune*: flat or sharp, over a drone or against a note. An adaptive staircase finds the smallest difference you hear.
  - *Intervals*
  - *Degrees*: scale degrees over a drone.

## Screen priorities

- **Fingerboard**: primary task is finding notes. Primary: the board and the prompt. Secondary: mode, guides, options (strings, range, clefs, drone key).
- **Rhythm**: primary task is tapping a rhythm in time. Primary: the notation, Start, the tap pad and tempo. Secondary: level, meter, options (click, bars, silent bars).
- **Ear**: primary task is answering what you heard. Primary: play and the answer buttons. Secondary: options per mode.
- **Settings** (the header gear): A4, vibrate on the beat, tap-timing calibration, clear progress.

## Data

There is one localStorage entry, `pureza-pocket`, on the origin the app is served from: settings, scores and per-note error averages. There is nothing else: no cookies and no server.

## Development

Serve this folder with any static server. From `cello-trainer`, use launch config `pocket` (`npx vite ../spencerschumann.github.io/pureza-pocket --port 5180 --strictPort`). The service worker registers only off localhost.

Release: bump `VERSION` in `sw.js` and `app.js`, then commit and push to `master`.

The notation glyphs in `glyphs.js` are from the Bravura font (SIL Open Font License).
