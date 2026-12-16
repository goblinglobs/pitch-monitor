# Plan: Train mode (Match exercise) for Vocal Pitch Monitor

Status: fully implemented — v1 (Train/Match), hold progress bar, raw
setting-independent scores (see "Scores" below), reference sounds
(voice/piano/sine, male formants), display tolerance ±5/±12/±25, and
long-term history (localStorage cache + JSON export/import — see "History
persistence" below and decisions/006), and history views (session list,
per-day aggregates + chart — decisions/007). This file is
the source of truth for the plan; if the session restarts, continue from here.

## Context

`pitch-monitor` is a fully client-side static app (`index.html`, `style.css`,
`app.js`, no build step, no dependencies). It already provides: YIN pitch
detection (50–1200 Hz) from the mic via `getUserMedia` + `AnalyserNode`, a
note/cents readout with a flat/sharp bar (±5¢ "just" zone marked), an active
piano key, a scrolling pitch trail, and one-take recording with inline replay.
Monitor mode must remain untouched in behavior.

## Goal

Add a **Train mode** whose v1 exercise is **Match**: hear a reference pitch,
sing it back, and get scored separately on (a) how close the attack lands and
(b) how stable the hold is.

## v1 spec

### Mode toggle
- Header toggle: **Monitor / Train**, styled as a segmented control (filled
  active segment, visually distinct from the standalone Record button).
  **Train is the default mode on load.** Monitor behaves exactly as before.
- In Train mode, clicking a piano key sets the target note (highlighted).

### Match exercise flow (state machine)
1. **Pick target** — click a key, or "Random" picks one inside the configured
   range (low/high keys set by clicking; default range C3–C5).
2. **Listen** — play a reference tone at the target (default length 1 s)
   connected to `audioCtx.destination` only. Never connect it to the
   analyser (the analyser is fed only by the mic source). UI note: use
   headphones to avoid speaker leakage into the mic. Timbre is selectable
   (see settings): `voice` (sawtooth through "ah" formant bandpass filters
   ~730/1090/2440 Hz + slight vibrato LFO), `piano` (additive harmonics with
   fast attack + exponential decay), or `sine`.
3. **Sing it back** — status "Sing now". The existing `SILENCE_RMS` gate
   detects voice onset; take the median of the first ~300 ms of voiced pitch
   as the sung note (reuse the `pitchHistory` median-smoothing approach).
4. **Score attack** — always record the signed cents error vs the target,
   `attackCents = round((sungMidiFloat − targetMidi) * 100)`, even when the
   pitch class differs (a wrong note is a large value like +700¢, not null).
   Set a `wrongNote` boolean flag when the rounded sung note ≠ target (used
   for display only). Grade label ("dead on" ≤ display tolerance, "close"
   ≤ 12¢, else "off") is display-only.
5. **Hold (default 3 s)** — score % of voiced time within ±5¢, ±12¢ and ±25¢
   of the target; all three are always computed and stored.
6. **Next** — manual "Next note" button (default) or auto-advance if enabled
   in settings. Streak = consecutive notes with |attackCents| ≤ tolerance.

### Scores (per attempt) — raw and setting-independent
Stored metrics never depend on settings, so long-term history stays comparable:
- `attackCents` — signed cents error at onset vs the target, always recorded
  (e.g. +8; a wrong note is a large value, not null).
- `wrongNote` — boolean: rounded sung pitch class differs from target.
- `holdPct5` / `holdPct12` / `holdPct25` — % of voiced hold time within
  ±5/±12/±25¢ of the target; all three always computed from the same frames.
  (5 = just-noticeable, 12 = commonly audible per the app's own footnotes,
  25 = clearly off.)
- `holdMeanCents` — signed, time-weighted mean cents over voiced hold time.
  Captures direction: negative = tends flat, positive = tends sharp.
  (`attackCents` is already signed, so attack direction needs no extra field.)
- `holdMeanAbsCents` — time-weighted mean of |cents| over voiced hold time.
  Captures severity: how far off on average, regardless of direction.

The settings tolerance is **display-only**: it picks the live green/amber/red
coloring, the attack grade label, and which `holdPct*` the results card
highlights. The streak is defined against a fixed ±5¢ attack, independent of
settings.

### Live feedback during an exercise
- Target key highlighted on the piano.
- Existing cents readout/marker colored: green ≤ tolerance, amber ≤ 12¢,
  red beyond.
- Pitch trail draws green/red per point (in/out of tune) instead of one color.
- Hold progress bar: a thin bar in the Train panel that fills over the hold
  window (0→100% of `holdLength` seconds) and is colored by the current
  in-tune state (green ≤ tolerance, amber ≤ 12¢, red beyond). Shown from
  attempt start, full at result, hidden outside Train mode.

### Results & session stats
- Results card per note: target, `attackCents` (+ grade label at the display
  tolerance, "wrong note" flag if set), and the `holdPct*` matching the display
  tolerance highlighted (all three available).
- Session counters: attempts, average |attackCents| (raw), best streak
  (fixed ±5¢ definition). These are **session-only** (in-memory
  `train.attempts`); persisted history does not feed them (decisions/006).
- Existing record button stays available for replaying takes.

### History persistence & backup (implemented — decisions/004, decisions/006)
- Every finished attempt is also appended to `train.history` and written through
  to localStorage under `pitchTrainHistory`, stored in the same
  `{ "version": 1, "entries": [...] }` envelope as the export file — export is a
  straight dump of the cache.
- No hard cap: on `QuotaExceededError` the oldest 10% of entries are dropped and
  the write retried. On load the blob is validated (`version === 1`) and each
  entry sanitized (malformed entries dropped, numbers clamped into range,
  entries sorted by `ts`).
- Settings panel has **Export / Import / Clear** buttons (+ hidden file input):
  - Export: `showSaveFilePicker` where available (Chromium), otherwise
    `Blob` + `createObjectURL` + `<a download>` of `pitch-train-history.json`.
  - Import: `<input type="file">` reads JSON, accepts `version: 1` only, merges
    deduping by `ts` + `targetMidi`; existing local entries win on conflict.
  - Clear: wipes history behind a `confirm()`.
- localStorage remains a cache; the exported file is the source of truth for
  backup. Entry schema (raw, unchanged from the export schema):
  ```json
  { "ts": "2025-01-14T20:31:05Z", "target": "C4", "targetMidi": 60,
    "attackCents": 8, "wrongNote": false,
    "holdPct5": 74, "holdPct12": 91, "holdPct25": 97,
    "holdMeanCents": 6, "holdMeanAbsCents": 9 }
  ```

### History views (implemented — decisions/007)
- A collapsed **History** block below the piano (visible in Train mode only;
  hidden in Monitor mode like the rest of the Train UI) shows two views:
  - **This session**: a table (`Time` / `Note` / `Attack` / `Hold ±tol¢`, sticky
    header) with one row per `train.attempts` entry, chronological — local
    time, target, signed `attackCents` (good/ok/bad at the display tolerance,
    like the results card), `holdPct*` at the display tolerance.
  - **Per day**: a table (like the session one; columns `Day` / `Attempts` /
    `Bias` / `Med |¢|` / `±5¢` / `Hold ±tol¢` / `Streak`, sticky header)
    aggregating raw `train.history` by local calendar day, newest day first — attempt count (with
    wrong-note count), signed mean attack over correct-note attempts only
    (flat/sharp bias; wrong notes are mistakes, not bias), **median** |attack|
    (robust to wrong-note outliers), % of attempts within ±5¢, avg hold% at
    the display tolerance, best streak within the day (fixed ±5¢, day
    boundary resets). Every column header (both tables) and the Chart label
    has a hover tooltip (`title`) explaining how the metric is calculated and
    what it's useful for.
- **Chart**: one canvas graph, oldest→newest left→right, metric selectable —
  median |attack| ¢ as bars (fixed 5/12¢ colors, dashed refs at 5/12¢), or
  hold as **three lines in one graph** (avg % within ±5/±12/±25¢, with legend
  and endpoint labels). Attempt count is shown in the per-day list only, not
  charted. Chart colors/scales are fixed so the display tolerance setting
  never changes the graph. Re-renders on load, finished attempt, import,
  clear, tolerance change, resize, and when the History block opens.

### Settings panel (Train mode), persisted in localStorage
| Option | Choices | Default |
|---|---|---|
| Display tolerance | ±5¢ (just) / ±12¢ (audible) / ±25¢ (clearly off) — live color + highlighted score only, never affects stored scores | ±5¢ |
| Reference tone length | 0.5 s / 1 s / 2 s | 1 s |
| Hold length | 2 s / 3 s / 5 s | 3 s |
| Reference tone | on / off | on |
| Reference sound | voice / piano / sine | voice |
| Next target | manual / auto-advance | manual |
| Range | low key + high key via piano clicks | C3–C5 |

## Future (agreed, NOT in v1)

- Other exercises: Hold-only, Slide (sirens), pure attack-only Match.
- Per-note history views: group entries by `targetMidi` and average the signed
  fields (`attackCents`, `holdMeanCents`) to show per-note flat/sharp bias
  (per-day views are implemented — decisions/007; per-note remain future).
- Automatic file sync (export/import stays manual).

## Out of scope

- No server, no build step, no dependencies; everything stays client-side.
- Monitor mode behavior unchanged.
- No automatic file sync in v1.

## Implementation notes

- Files to touch: `index.html` (Train panel, settings, results card),
  `style.css` (panel, target-key highlight, green/amber/red states),
  `app.js` (mode state, exercise state machine, oscillator reference,
  scoring, trail coloring, settings load/save, history
  `loadHistory`/`saveHistory`/`exportHistory`/`importHistoryFile`/`clearHistory`,
  history views `aggregateByDay`/`renderSessionList`/`renderDayList`/`drawDayChart`).
- Reuse: `detectLoop`, `yinPitch`, `SILENCE_RMS` gate, `pitchHistory` median,
  cents computation in `updatePitchUI`, recorder (`toggleRecording`).
- `playReference(midi)` builds the selected timbre (voice formant synth /
  piano additive synth / sine) with a gain envelope; all recipes are pure
  Web Audio oscillators + filters, no audio assets.
- The exercise state machine hooks into the existing rAF loop: while an
  exercise is active, each detected frame feeds the scoring logic in
  addition to the normal UI updates.

## Verification

- Serve over HTTP (`python3 -m http.server 8000`), allow mic.
- Monitor mode: unchanged behavior (note, cents, trail, record/replay).
- Train mode: set target by key click and by Random within range; reference
  tone audible and not detected as input (headphones); attack scoring stores
  raw `attackCents` even for wrong notes (plus `wrongNote` flag); all three
  `holdPct5/12/25` stored and unchanged when the display tolerance setting is
  changed (only colors/highlight/grade change); settings persist across
  reload; streak (fixed ±5¢) and avg |attackCents| update; results card shows
  attack and hold scores separately; hold progress bar fills over the hold
  window colored by in-tune state.
- History: a finished attempt lands in localStorage `pitchTrainHistory`
  (version-1 envelope) immediately; reload restores it sanitized; Export
  produces the version-1 JSON file; Import merges a file deduping by
  `ts` + `targetMidi` with local entries winning; Clear (behind confirm) wipes;
  stored entries never change when the display tolerance setting changes.
- History views: session list shows one line per session attempt; per-day list
  aggregates `train.history` by local day (count + wrong notes, signed mean
  attack over correct notes, median |attack|, % within ±5¢, avg hold%,
  within-day best streak ±5¢); the chart draws median |attack| bars or a
  3-line hold graph (±5/±12/±25¢) and
  is non-blank when history exists; views update after an attempt, import,
  clear, and tolerance change.
