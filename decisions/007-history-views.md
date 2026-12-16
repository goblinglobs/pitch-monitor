# 007 — History views: session list, per-day aggregates, bar chart

## Context
History persists in localStorage and exports to a file (006), but there was no
way to *see* it: only the session stats line existed. The user wants (1) one
line per attempt of the current session and (2) per-day aggregates with a
visualization.

## Decision
- A **History** block (collapsed `<details>`) below the piano, visible in Train
  mode only, shows both views.
- **Session view**: a table (Time / Note / Attack / Hold columns, sticky
  header) with one row per entry of `train.attempts` (session-only, in-memory),
  chronological: local time, target note, signed `attackCents` colored by the
  display tolerance (same good/ok/bad semantics as the results card), and
  `holdPct*` at the display tolerance.
- **Per-day view**: aggregates computed on the fly from raw `train.history`,
  grouped by **local calendar day** (`YYYY-MM-DD` local). Per day: attempt
  count with wrong-note count, signed **mean** `attackCents` over correct-note
  attempts only (flat/sharp bias — a wrong note is a mistake, not a habit),
  **median** |`attackCents`| (robust to wrong-note outliers; the mean is
  dragged to hundreds of ¢ by a single +700¢ wrong note), % of attempts within
  ±5¢, avg `holdPct5/12/25` (mean is fine here — bounded 0–100), and best
  streak *within that day* (fixed ±5¢ rule; a day boundary resets it).
  Rendered as a table (Day / Attempts / Bias / Med |¢| / ±5¢ / Hold / Streak,
  sticky header), newest day first.
- **Chart**: one canvas graph, one x-position per day, left→right
  oldest→newest, with a metric selector: median |attack| ¢ as **bars**
  (colored by the *fixed* 5/12¢ thresholds, dashed reference lines at 5¢ and
  12¢, value label on each bar), or hold as **three lines in one graph** —
  avg % within ±5/±12/±25¢ (distinct colors + legend, endpoint labels on the
  newest day). Attempt count is list-only, not charted (volume says nothing
  about quality). Day labels below, thinned when crowded. Chart colors and
  scales are fixed, so the graph does not change when the display tolerance
  setting changes.
- Views re-render on: load, finished attempt, import, clear, tolerance
  change (labels), window resize, and when the History block is opened.

## Why
Deriving views on the fly keeps stored entries raw and setting-independent
(002) — aggregation is display logic, not stored data. Local-day grouping
matches how the user thinks about practice days (ts is stored as UTC ISO).
Fixed thresholds in the chart keep the graph comparable across settings
changes, same rationale as the fixed ±5¢ streak (002).

## Consequences
- Per-note views (group by `targetMidi`, average signed fields) remain future
  work; per-day is the implemented granularity.
- Day streak is within-day only; a cross-day "best streak" would need ordered
  replay across days and is not shown.
- The chart is redrawn on demand; with very many days bars get thin, labels
  thin out automatically.
