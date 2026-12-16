# 004 — History will live in a file outside the browser (future)

## Context
Session stats were in-memory only (wiped on reload). The user wants history
backed up outside the browser. The app is fully client-side with no server.

## Decision
History entries are already shaped for this (`ts`, `target`, `targetMidi`,
`attackCents`, `wrongNote`, `holdPct5/12/25`, `holdMeanCents`,
`holdMeanAbsCents`). Future feature: **export** the localStorage history to a
JSON file via download (`Blob` + `createObjectURL`, same mechanism as the
recorder), or directly to a chosen file via the File System Access API where
available (Chromium); **import** via `<input type="file">`, merging and
deduping by `ts` + `targetMidi`. localStorage remains a cache; the file is the
source of truth for backup. Format: `{ "version": 1, "entries": [...] }`,
human-readable and diff-friendly so git/Dropbox backups are meaningful.

## Why
Browsers sandbox web pages — they cannot write to arbitrary paths on their
own, but download/upload plus the File System Access API cover backup without
a server, preserving the "nothing leaves the device" property.

## Consequences
Per-note flat/sharp bias views (group by `targetMidi`, average the signed
fields) become possible once history persists.
