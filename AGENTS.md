# AGENTS.md — working in this repo

Vocal Pitch Monitor: a static, fully client-side web app (`index.html`,
`style.css`, `app.js`). No dependencies, no build step, no server code — keep
it that way. Nothing may leave the device (no network calls, no analytics).

## Read first

- `TRAINING_MODE_PLAN.md` — **source of truth for the Train mode**. Read it
  before changing anything about Train mode, and update it in the same change.
- `decisions/` — numbered decision records (ADR-lite: context / decision /
  why / consequences), for **important decisions only**: architecture, scoring
  invariants, storage formats, algorithms. Minor UI tweaks and one-off fixes
  do not belong there. Before reversing or "fixing" something, read the
  relevant record; when you make an important new decision, add the next
  numbered file and link it from the plan. The folder is useful precisely
  because it records *why*, not just *what* — keep it scarce so it stays
  worth reading.

## Conventions

- Serve over HTTP for microphone access (`python3 -m http.server 8000`);
  mic is requested automatically on page load.
- Monitor mode behavior is frozen; extend via Train mode or additive changes.
- Reference tones go to `audioCtx.destination` **only**, never into the
  analyser. Tell users to use headphones (speaker leakage into the mic).
- Settings persist in `localStorage` under `pitchTrainSettings` and must be
  sanitized on load.
- **Scoring invariant**: stored per-attempt metrics (`attackCents`,
  `wrongNote`, `holdPct5/12/25`, `holdMeanCents`, `holdMeanAbsCents`) are raw
  and must never depend on settings. The tolerance setting (±5/±12/±25¢) is
  display-only. Streak is fixed at ±5¢. See `decisions/002`.
- History export schema (`version: 1`) is defined in the plan and
  `decisions/004` — new stored fields must be added there too.
- `previews/` holds reference-sound WAVs; regenerate with `previews/gen.py`.
- Do not commit unless asked.

## Verifying changes

- `node --check app.js`.
- Headless browser (mcp_browser) against a **fresh port** — the browser caches
  `app.js` across ports it has seen. Headless has no mic, so drive the
  exercise logic directly: `setMode('train')`, `startAttempt(midi)`,
  `onPitchFrame(midiFloat, cents)` with `train.attackStart`/`train.holdStart`
  backdated to skip wall-clock waits. Check `browser_console_messages` for
  errors (favicon 404 is fixed; any new error is a bug).
