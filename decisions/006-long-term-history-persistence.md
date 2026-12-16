# 006 — Long-term history: persist in localStorage, back up via JSON file

## Context
Train attempts were scored into `train.attempts` (in-memory only, wiped on
reload). The user wants results saved long term. Decision 004 already fixed the
entry schema and the export-file format `{ "version": 1, "entries": [...] }`;
still open were retention in the browser cache, the import conflict rule, and
whether persisted history feeds the stats line.

## Decision
- Every finished attempt is appended to `train.history` and **written through
  to localStorage** under `pitchTrainHistory`, stored in the same
  `{ "version": 1, "entries": [...] }` envelope as the export file — so export is
  a straight dump of the cache, and the two can never drift apart in format.
- **No hard cap.** On `QuotaExceededError` the oldest 10% of entries are
  dropped and the write retried until it succeeds. The exported file remains
  the source of truth for backup (004).
- On load, the stored blob is validated (`version === 1`) and every entry is
  sanitized: malformed entries are dropped, numbers clamped into range, entries
  sorted by `ts`. The same sanitization applies to imported files.
- Export: `showSaveFilePicker` where available (Chromium) writing
  `pitch-train-history.json`; otherwise `Blob` + `createObjectURL` +
  `<a download>` (same mechanism as the recorder). Import: `<input type="file">`,
  accepts `version: 1` only, merges into history deduping by
  `ts` + `targetMidi` with **existing (local) entries winning** on conflict.
  A Clear button wipes history behind a `confirm()`.
- The stats line (attempts / avg |attack| / best streak) stays **session-only**
  (`train.attempts`); `train.history` is kept separately and used only for
  persistence, export and import.

## Why
Write-through is crash-safe and costs one small `setItem` per attempt. Keeping
the stats semantics unchanged preserves the v1 spec ("session counters") while
history is purely additive. Local-wins merging means importing an old backup
never clobbers newer local data. Reusing the file envelope inside localStorage
removes any conversion step. Trimming only on quota errors (instead of a hard
cap) keeps the maximum possible history in the browser.

## Consequences
- localStorage is a cache: if the quota forces trimming, only previously
  exported files preserve the oldest attempts.
- Per-note flat/sharp bias views (group by `targetMidi`, average the signed
  fields) can later be built directly on `train.history`.
- Files with `version > 1` are rejected on import until a migration path exists.
