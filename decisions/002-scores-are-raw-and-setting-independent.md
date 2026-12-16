# 002 — Stored scores are raw and independent of settings

## Context
A tolerance setting (±5/±10/±15¢ initially) was used both for live coloring
and for computing the stored hold score. That makes history non-comparable
across setting changes. Wrong notes nulled `attackCents`. Thresholds 10/15 had
no source; 5 and 12 come from the app's own footnotes (just / audible).

## Decision
- Stored per attempt, always, regardless of settings: `attackCents` (signed,
  always recorded — a wrong note is a large value like +700¢, with a separate
  `wrongNote` boolean flag), `holdPct5`/`holdPct12`/`holdPct25`,
  `holdMeanCents` (signed mean = direction), `holdMeanAbsCents` (mean |cents|
  = severity).
- The tolerance setting is **display-only** (live green/amber/red, grade
  label, highlighted score) and its options are **±5 / ±12 / ±25¢** (just /
  audible / clearly off).
- Streak is defined against a fixed ±5¢ attack.

## Why
Long-term history must stay comparable; settings are a view preference, not a
measurement. Cents-vs-target is well-defined for any sung pitch, so a wrong
note should record its distance, not null. 5/12 are the app's existing
perceptual anchors; 25 is "clearly off". `holdMeanCents` alone can cancel out
(+20/−20 wobble averages to 0), so severity needs `holdMeanAbsCents`.

## Consequences
History export schema (`version: 1`) stores only these raw fields — no
tolerance field. Changing settings never alters stored data.
