# Vocal Pitch Monitor

A free, fully client-side vocal pitch monitor and pitch trainer. Sing or play
into your microphone and see the detected note in real time on an interactive
piano, with a cents-accuracy bar showing flat/sharp intonation. A Train mode
turns it into a pitch exercise: hear a reference note, sing it back, get scored.

## Run

No build step. Serve the folder over HTTP (required for microphone access):

```bash
npx serve .
# or
python3 -m http.server 8000
```

Then open http://localhost:8000 and allow microphone access (requested
automatically on page load).

## Features

**Monitor mode** — live note + cents readout, flat/sharp accuracy bar (±5¢
"just" zone, ±12¢ audible zone), active piano key, scrolling pitch trail,
one-take recording with inline replay.

**Train mode (Match exercise, the default mode on load)** — click a piano key or press Random (within a
configurable range), hear a reference tone, sing it back. Each attempt is
scored with raw, setting-independent metrics:

- `attackCents` — signed cents error at onset; always recorded, even for wrong
  notes (`wrongNote` boolean flag alongside)
- `holdPct5` / `holdPct12` / `holdPct25` — % of voiced hold time within
  ±5/±12/±25¢ of the target
- `holdMeanCents` / `holdMeanAbsCents` — signed mean (direction: flat/sharp
  bias) and mean absolute (severity) cents during the hold

Live feedback while exercising: target key highlighted, cents readout and a
hold progress bar colored green/amber/red, green/red pitch trail. Results card
per note plus session stats (attempts, avg |attackCents|, best streak — streak
fixed at ±5¢). Settings (display tolerance ±5/±12/±25¢, tone length, hold
length, tone on/off, reference sound voice/piano/sine, next manual/auto,
range) persist in `localStorage`. The display tolerance only affects colors
and which score is highlighted — never the stored scores.

## How it works

- `index.html` / `style.css` / `app.js` — static app, no dependencies
- Microphone input via `getUserMedia` into a Web Audio `AnalyserNode`
- Pitch detection with the YIN algorithm (cumulative mean normalized
  difference + parabolic interpolation), 50–1200 Hz range
- Reference tones are synthesized with Web Audio oscillators/filters and
  connected to `destination` only — never into the analyser. Use headphones to
  avoid speaker leakage into the mic
- All signal processing happens in the browser; nothing leaves the device

## Files

- `index.html` — page structure (mode toggle, monitor UI, train panel, recorder)
- `style.css` — styling
- `app.js` — audio pipeline, pitch detection, piano/trail rendering, recording,
  train-mode exercise state machine and scoring
- `TRAINING_MODE_PLAN.md` — agreed plan for the train mode (source of truth)
- `decisions/` — decision records: what was decided and why
- `previews/` — sample reference sounds (WAV) and the generator script
