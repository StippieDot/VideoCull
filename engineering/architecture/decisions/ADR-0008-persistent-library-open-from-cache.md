# ADR-0008: Sessions open from the cache and verify the folders in the background

- **Status:** Accepted, 2026-12-07. Implemented.
- **Related:** [ADR-0004](ADR-0004-single-cache-worker-and-additive-schema.md), [ADR-0005](ADR-0005-processing-outside-react-with-per-run-cancellation.md), [ADR-0007](ADR-0007-main-process-run-ownership.md); roadmap Phase L, [issue #2](https://github.com/StippieDot/VideoCull/issues/2)

## Context

Opening a folder runs `scan-directory`: a full recursive walk (`scanDirectory`), then a per-folder cache
reconcile (`reconcileScannedVideosByFolder`) that loads the cached rows, merges them with the walk and writes
every row back. Nothing is shown until both finish.

Measured with the scan diagnostics (roadmap L.0, cache local in every run):

| Drive | Videos / cache DBs | Walk | Reconcile |
|---|---|---|---|
| SFTP mount, cold / warm | 14,356 / 537 | 32.1 s / 2.4 s | 5.4 s / 3.2 s |
| Google Drive mount, cold / warm | 34,164 / 9,839 | 52 min / 10 s | 2.2 min / 58–67 s |

In the warm Google Drive reconcile, reading the cached rows took 2.9 s and writing them back 16.4 s; the rest
(~39 s) is per-folder overhead: opening each cache DB (schema statements and column checks on every open),
folder registration and worker round trips.

Folder modified times change on add, rename and remove on local NTFS, on add only on the SFTP mount, and never
on the Google Drive mount.

## Decision

1. **Open from the cache.** Opening a session reads the rows of the cached folders under each loaded folder
   from the existing per-folder cache DBs and shows them at once. It is a read-only path: no folder
   registration, no writes, no thumbnail-folder creation. No second copy of the list (snapshot file) is kept,
   so review decisions shown are always the stored ones.
2. **Verify in the background.** The existing walk and reconcile run afterwards as a `processing-runs` run,
   cancelled by `invalidateSession()`. Its result reaches the renderer as a change list (added, removed,
   size or date changed); the selection, filters and Review are kept.
3. **Unverified until checked.** `library-registry` records cached rows without a file identity. Delete
   refuses such a video ("not checked yet") until the check has recorded the full identity from the walk.
   The cache keeps only size and modified time, which cannot tell a replacement file at the same path from
   the reviewed one. The UI shows only a status line while the check runs; tiles are not marked individually.
4. **Processing does not wait.** Metadata and thumbnails start on the cached rows; videos the check adds join
   the queue.
5. **No folder-time shortcut.** Folders are not skipped by modified time: the shortcut only works on local
   drives, where the walk is already fast. The background check instead pauses its reads on the drive a video
   is playing from.

## Rationale

- The cold walk is the wait users report (issue #2). Moving it to the background removes it on every drive
  type, without relying on drive behaviour.
- Reading cached rows is cheap (2.9 s for 34k videos); the cost is per-DB overhead, which the read-only path
  avoids in part and which can be reduced further without changing this decision.
- Review decisions cannot be undone by the background write: the cache upsert keeps `status`, `rating`,
  `favorite` and `bookmarks` unless the file's size or date changed (`createVideoBatchWriter`). The roadmap's
  open question about waiting for 3.3's "all saves settled" signal is therefore not a blocker.

## Consequences and trade-offs

- For the length of the check, the list can contain videos that no longer exist and miss new ones. Delete
  refuses unchecked videos, which covers the dangerous case; playing or processing a missing file fails like
  any unreadable file.
- A video cannot be deleted until the check has reached its folder, and the videos of an unreachable
  (offline) folder cannot be deleted at all.
- Two pipelines feed the renderer for one session (cache rows, then the change list). The change list must
  be applied against the current store, never replace it.
- A first open of a folder with no cache still waits for the walk, as today.
- Writing every row back on each check (16.4 s here) and the per-DB open cost remain; both are later
  optimisations of the background check, not of what the user waits for.

## Alternatives considered

- **Snapshot file per loaded folder.** Fastest open, but a second copy of review state that can drift from
  the DBs. Rejected.
- **Folder modified-time snapshot (skip unchanged folders).** Unreliable on SFTP and cloud mounts, the drives
  that need it. Rejected; `scripts/folder-mtime-check.js` stays to re-test drive types.
- **Platform change journal (NTFS USN).** Windows-only, no help for mounts, needs a signed helper. Not pursued.
