# 005 — UI choices: favicon, hold progress bar, settings persistence

## Context
Misc UI decisions made while building Train mode.

## Decision
- **Favicon**: inline SVG data URI (white eighth note on a `#4169E1` rounded
  square) — no extra file, and it removes the favicon 404. App accent color
  remains `#e8442e`.
- **Hold progress bar**: thin bar in the Train panel filling 0→100% over the
  hold window, colored by current in-tune state (green ≤ tolerance, amber
  ≤ 12¢, red beyond), so hold timing is visible while singing.
- **Settings** persist in `localStorage` under `pitchTrainSettings` and are
  sanitized on load (unknown tolerance → 5, unknown sound → voice), so old or
  corrupt values can't break the app.
- **Results card** shows Target, Attack (cents + grade, wrong-note flag),
  Hold ±5/±12/±25 (display-tolerance one highlighted, others dimmed), Hold
  mean, Hold |mean|.

## Why
Visual time feedback was requested during holds; data-URI favicon keeps the
repo file count down; persisted, sanitized settings survive reloads safely.

## Consequences
None outstanding.
