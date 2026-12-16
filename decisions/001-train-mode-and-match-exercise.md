# 001 — Train mode with the Match exercise

## Context
The app was a pure monitor: live pitch, cents, trail, recording — no target,
no scoring. Goal: use it to train singing in pitch.

## Decision
Add a separate **Train mode** (Monitor mode stays byte-for-byte in behavior).
The v1 exercise is **Match**: pick a target note (key click or Random within a
configurable range) → hear a reference tone → sing it back → attack scored in
signed cents, then a short hold scored as % of voiced time in tune. The two
are scored and stored **separately** so history can chart them independently.

## Why
Match is the exercise that trains the actual skill — hear a pitch, reproduce
it from memory, get told the exact error. Hold-only would just train
sustaining whatever you already sing. Separate attack/hold scores because
attack accuracy and hold stability improve independently.

## Consequences
Exercise state machine (`idle → reference → listen → hold → result`) hooks
into the existing rAF detection loop; `onPitchFrame`/`onSilenceFrame` feed it.
Other exercises (Hold-only, Slide, pure attack) remain possible later.
