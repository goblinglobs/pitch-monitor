# 003 — Reference tone: synthesized, destination-only, selectable timbre

## Context
Match needs an audible reference. A sine oscillator was the first
implementation; users asked for something more like a human voice or piano.

## Decision
- Reference tones are **synthesized** with Web Audio oscillators/filters (no
  audio assets): `voice` (default) = sawtooth + 5.5 Hz vibrato LFO (±7¢)
  through male "ah" formant bandpass filters at 730/1090/2440 Hz; `piano` =
  6 additive harmonics with `setTargetAtTime` decay (fundamental tau ≈ 0.9 s,
  higher harmonics faster); `sine` = plain tone.
- Connected to `audioCtx.destination` **only**, never into the analyser (the
  analyser is fed solely by the mic source). UI notes recommend headphones to
  avoid speaker leakage into the mic.
- Tone length configurable (0.5/1/2 s), tone on/off (off = match visually from
  the highlighted key).

## Why
Keeps the app dependency-free and fully client-side. Formants (not pitch)
carry the male/female voice timbre; male set chosen as good enough. The
initial piano recipe used `exponentialRampToValueAtTime` to near-zero, which
perceptually died in a fraction of the intended time — fixed with
`setTargetAtTime` so the note rings for the full tone length.

## Consequences
`playReference()` builds the selected recipe; preview WAVs of all three live
in `previews/` (regenerate with `previews/gen.py`).
