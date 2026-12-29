# Backlog

This file tracks issues and product improvements that are still relevant in the current build. Completed work and disproven findings are intentionally omitted.

## High

### 1. Background media analysis is not tuned to measured storage speed

- Thumbnails, metadata, fingerprints, full hashing and sound reading share one limit through `electron/processing-scheduler.js`. On Windows a hard disk gets a cap of 2, and new work on a drive waits while VideoCull plays from it.
- The hard-disk cap is a guess: no internal or USB hard disk has been measured.
- Mounted remote storage has no cap. Drive-type classification alone is not reliable there, because a mount may report itself as a fixed NTFS drive. On a measured Google Drive mount parallel work scaled well, so one fixed cap for remote storage would be wrong too (ADR-0009).
- macOS and Linux disks are not classified, so hard disks there have no cap.
- Picture checks for partial clips keep their own count outside the scheduler.
- VideoCull cannot see playback in another player, so processing can still slow that down. The manual processing pause is the fallback.

Proposed direction:

- Measure an internal and a USB hard disk and set the cap from the result.
- Only if fixed caps prove insufficient: adapt per source from bounded measurements of real read and seek behavior, not from one sequential speed test.
- Optionally reduce the shared limit while the window is minimized or in the background. This lowers resource use, heat, and fan noise at the cost of longer processing time.

### 31. Duplicate detection and Partial Clips silently exit with no matches on large cloud-mounted sessions

- Both Find Duplicates and Find Partial Clips can finish without starting a scan, write nothing to the log, and report "No duplicates found" / "No partial clips found" (`src/App.tsx`). Observed on a cloud-mounted library (~34,164 videos in ~9,839 folders) and on a combined session (~48,520 videos) pairing that library with an SFTP-mounted library (~14,356 videos in ~537 folders), while the SFTP-mounted library alone works normally.
- Because `find-partial-clips` always logs `[find-partial-clips] Done` or `[find-partial-clips] Failed` once it passes `comparableVideos` (`electron/main.js`), zero log output combined with an empty `ok` result proves both `find-duplicates` and `find-partial-clips` are hitting the `if (safeVideos.length < 2)` early return immediately after `comparableVideos(videos)`.
- Two issues combine here:
  - **Silent false empty result and missing diagnostics:** `comparableVideos` drops videos across its four validation gates (`VALID_VIDEO_ID`, `isKnownVideoRecord`, `isPathWithinAnyDir`, `stillLeadsToScannedFile`) without logging, and `safeVideos.length < 2` returns `{ status: 'ok' }`, causing the UI to tell the user no matches exist rather than reporting that videos were rejected.
  - **Video rejection and startup bottlenecks on large mounted libraries:** `comparableVideos` runs sequential per-video `fs.promises.realpath` checks (`isPathWithinDir` in `electron/main-helpers.js`), silently drops videos on non-`ENOENT` `realpath` errors or unrecorded links when opened from cache before a walk finishes, and `libraryRegistry` (`electron/library-registry.js`) mixes `pathKey`-normalized `realPathOwners` with raw case-sensitive path lookups (risking drops on cache-vs-walk case mismatch or cross-root link ownership). Separately, `loadDuplicateCacheState` (`electron/duplicates.js`) and `readSound` (`electron/partial-clips.js`) open all folder databases sequentially on the single cache worker with no progress updates, thrashing the connection pool on 9,800+ folders and queuing behind the background folder check.
- Proposed direction:
  - Log a single summary warning in `comparableVideos` whenever videos are dropped, with counts per rejection gate (input count, accepted count, and per-gate drops), and reproduce on both the cloud-mounted library alone and the combined two-mount session to pinpoint the exact failing gate (including why the SFTP-mounted videos are also dropped in the combined session).
  - Fix the confirmed rejection root cause and stop returning `{ status: 'ok' }` with empty results when `comparableVideos` rejects the session's videos; surface a clear warning or error instead of "No duplicates found" / "No partial clips found".
  - Eliminate the redundant sequential `realpath(baseDir)` and per-video `realpath` storm in `comparableVideos` on large remote mounts, and keep `libraryRegistry` path-case handling consistent between cached and walked entries.

## Medium

### 4. Renderer video state still scales through whole-array updates

- The renderer keeps complete video records in arrays and several update paths copy, merge, or filter those arrays when only a small number of videos changed.
- The focused view-level caches reduce immediate UI stalls, but allocation and garbage-collection pressure still grows with the full session size.
- Normalize video records by ID and keep ordered ID lists for views so individual status and metadata updates can be applied incrementally.
- This touches most store selectors and update paths, so it needs dedicated regression and performance coverage rather than a release patch.

### 5. Visual duplicate processing still holds one full copy of every frame

- Frames now live in one shared buffer that the worker reads without copying, and the mirrored comparison no longer builds copies. At 50,000 videos x 3 samples the peak went from +546 MB to +262 MB, so what remains is a single copy of the payload (about 1 KB per sample).
- Only worth doing if that single copy proves too large on real libraries: load frames per duration window from the database instead. It cuts memory further at the price of repeated database reads.
- Keep exact result equivalence, and benchmark throughput before adopting it.

### 6. IPC and cache reads often move complete video records

- Several operations serialize or hydrate complete video objects even when the caller needs only IDs, paths, status, or a small metadata subset.
- Introduce purpose-specific IPC payloads and targeted SQLite column queries for the highest-volume paths.
- This can reduce peak memory and serialization work, but requires coordinated contract changes across the main process, preload, renderer, and tests.

### 29. One cache database per cache root instead of one per folder

- Every video folder has its own SQLite file. On a cloud-mounted library of 34,164 videos in 9,863 folders, opening from the cache takes about 62 s even with read-only opens, almost all of it opening files (about 6.3 ms each); the warm folder check spends about 39 s of its 58–67 s on per-database overhead.
- Proposed direction: one `library.db` per cache root in Centralised and Per-drive mode, with an indexed folder column. Distributed keeps one database per folder. Opening a subfolder as root then reads the same rows, and `splitDescendantRowsFromParentDb` goes away.
- Must hold before it ships:
  - Every query that treats the whole database as one folder gets a folder filter, with a two-folder test each: `pruneStaleVideosBefore` deletes every row the current check did not touch, which in a shared database would delete other folders' decisions. Also `loadCacheVideos` without ids, the read-only loader, clear cache and pruning of missing folders.
  - Corruption recovery changes: a corrupt database is quarantined and started fresh today, which would drop the whole library's decisions. Back up and restore instead.
  - Folder scoping uses a lowercased (Windows) folder key with one trailing separator and range queries, not `LIKE` (wildcards in folder names, ASCII-only case folding). Drive roots already end in a separator.
  - The import from per-folder files resolves the same video found in a parent and a child database, and keeps the old files for one release so a downgrade does not show an empty library.
  - Writes stay chunked; no automatic VACUUM. Clearing a folder no longer frees disk space by itself.
- Consider keeping data that can be recomputed (fingerprints, bursts, audio words) in a separate attached database, so it can be deleted on corruption and backups of decisions stay small. Cascading deletes do not cross attached databases.
- Start with a throwaway import of existing databases into one file to measure open time and file size on the large library before committing to the migration.
- Do together with item 30, so the new database stores anchor-relative paths from the start.

### 30. Per-drive and Distributed caches lose decisions when a drive letter or folder location changes

- Cached rows store absolute paths and a video's id is `md5(path:size)`; the check matches cached rows by id only.
- Per-drive: a custom cache location is looked up by drive letter (`getDriveKey`) and the database file name is a hash of the absolute folder path. Mounting the same drive under another letter finds no cache, and a found row would not match.
- Distributed: moving the folder, or opening it on another machine under another path, gives every video a new id, so its decisions are not applied. Moves made inside VideoCull are not affected.
- Proposed direction: store paths relative to an anchor (the volume root for Per-drive, the folder for Distributed) and record the anchor in the database. When the database is opened from a different anchor, rebase paths and ids in one transaction, including the fingerprint, burst and audio rows; thumbnails are stored by file path and do not move. Find Per-drive caches by a volume marker instead of the drive letter.
- Duplicate results and picture checks are keyed by video id and must be rebuilt after a rebase; check whether sessions or the renderer keep ids too.
- Out of scope unless asked: a folder renamed within a drive (needs a size and modified-time fallback match, with false-match risk) and relinking a moved folder in Centralised mode.

### 16. macOS builds are not notarized and cannot update themselves

- Issue #29. The macOS beta ships unsigned, so Gatekeeper blocks the first launch until the person runs `xattr -cr` or allows it in System Settings (README documents this), and the app does not update itself.
- Self-update on macOS needs a signed and notarized app, which needs an Apple Developer ID and signing secrets in the release workflow. Until then new versions are a manual download.
- Proposed direction: sign and notarize in `release.yml` once an Apple Developer account exists, then enable the updater for the macOS build. Keep the manual-download note in the README until it does.
- The macOS beta should not be called stable before this lands or the first-launch step is judged acceptable by testers.

### 33. Drives are only told apart by Windows drive letters

Found by reading the code; the cost below was measured with synthetic paths on Windows, and nothing was run on macOS or Linux.

- **Playback holds work on every drive.** `getDriveKeyForPath` (`electron/main-helpers.js`) returns an empty key for every macOS and Linux path. Playing any video therefore holds new processing and folder checks, including the background rescan, on all drives instead of only the played one.
- **The hold is expensive.** `takeRunnable` (`electron/processing-scheduler.js`) skips the rest of a held drive's queue only for paths with a drive letter, and checks every other path one by one every 250 ms. With 34,000 held items that took about 50 ms per check, against 2.5 ms with drive letters. Network paths (`\\server\share`) on Windows take the slow route too.
- **A custom per-drive cache folder cannot be chosen.** `currentDriveKey` in `src/components/SettingsModal.tsx` matches a drive letter only, so on macOS, Linux and Windows network paths the button stays disabled and asks to open a folder that is already open. `validate-cache-location` in `electron/main.js` uses the same empty key.
- **Deleted folders stay in recent sessions.** `folderVolume` (`src/sessions.ts`) returns null on macOS and Linux, so a deleted folder is never told apart from a disconnected drive and stays listed as unavailable.
- Proposed direction: use the mount-aware `getDriveKey` from `electron/cache.js` for all of these and let the scheduler skip by that key. Add macOS and Linux paths to the existing Windows-only drive key test.

### 34. Scanning a whole drive lists videos in the trash

- `IGNORED_DIRECTORIES` in `electron/scanner.js` has no trash folders (`$RECYCLE.BIN`, `.Trash`, `.Trashes`, `.Trash-<uid>`) and the scanner does not skip macOS `._*` companion files. Found by reading the code, not reproduced.
- Opening a whole drive can list deleted videos again. **Rescan in the background after delete** makes this more likely, because the check runs right after files move to the trash.
- Proposed direction: skip those folders and files in the scanner, with a test, but still allow a trash folder the person opens on purpose.

### 35. Trash failures on macOS and Linux are not told apart

- `classifyDeleteError` (`electron/file-ops-delete.js`) matches English text. macOS returns a localized message, so on a Mac in another language a drive without a trash probably ends as an unknown error and permanent delete is not offered. No files are lost.
- On Linux, Electron returns the same message for every cause. A permission problem or a missing `gio` or `kioclient` is therefore also reported as an unavailable trash, and permanent delete is offered after confirmation.
- Needs the real messages from a USB drive and a network folder on both systems before changing the classification.

### 36. No check launches the app on macOS or Linux

- `test.yml` runs the unit and native cache tests on all three systems, but the Playwright tests run on none of them. `release.yml` builds the packages without starting one, so a package that does not start would go unnoticed.
- Proposed direction: start each package once in the release workflow and wait for its window, then consider running the Playwright tests on Linux under a virtual display.

### 22. Photo support (images next to videos)

- Issue #42. A contributor asked for photo culling in the same app, for folders that mix photos and videos, and built a working proof of concept: https://github.com/Daveja-Vu/VideoCull/tree/feat/photo-support-and-enhancements (based on 2.5.0, about 35 files, one branch). Offered credit if parts are adopted.
- It covers: scanning common image formats, metadata and a single thumbnail with EXIF rotation, a full-size photo viewer in Review, photo duplicate detection (one hash per photo, keeper by pixel area), a media-type selector (videos, photos or both) saved with the session, and megapixel badges.
- Not committed. The open question is scope: the app's name and focus are about video, and photo culling has many existing alternatives. Decide whether VideoCull should handle both before any code is adopted.
- Evaluate it separately from the other ideas in that branch (#23, #24). It touches the scanner, probe, thumbnail, duplicate and keeper code, so it overlaps items 9 (keeper copies) and the single-thumbnail cut-off (roadmap 2.4), and its photo-aware cache pruning (skipping prune when only one media type is scanned) needs checking against Phase L.
- If adopted: extract it from the branch in reviewable pieces rather than merging the branch, and re-run the duplicate and thumbnail tests, since a fixed-size single frame changes the duration assumptions in `electron/duplicates.js`.

## Low

### 23. Folder-mapped number keys that move a file

- Issue #42 (contributor idea, separate from photo support). Keys 1 to 9 and 0 each map to a destination folder with a tag label; pressing one in Review moves the current file there and advances, and in the grid it moves the whole selection, with undo.
- Overlaps roadmap 6.3 (Move to folder) and 3.4 (Tags), including its no-overwrite and journal rules, so build it on those instead of the branch's own move handlers. The branch adds `move-videos-to-folder` and `restore-moved-videos`, which would bypass the safety work planned in Phase 6.
- Revisit when 6.3 ships.

### 24. Remember window size and position

- Issue #42 (contributor idea). A setting, on by default, that restores window size, position and maximized state, checking the saved position is still on a connected display.
- Small and independent of everything else. Not scheduled; no demand beyond this report yet.

### 25. Browse the grid by folder

- A community fork (HeizoFinds/VideoCull) shows folders as cards with a cover built from cached frames, one level at a time, and restores the scroll position when going back up. Worth having; its implementation adds a navigation layer beside the existing grid instead of building on it, so reimplement rather than port.
- Build it as a second way to show the grid's existing folder groups (the folder headers and their menu, `buildFolderHeaderMenu`), with a breadcrumb in the location bar. Filters, sorting, marking and counts stay the same in both views.
- Decide first: selection and keyboard navigation across levels; whether a folder holding one video opens it directly (leaning no); what the cover shows for folders without processed frames.
- Not scheduled. Make it a roadmap phase once Phase L lands, since L changes how folder rows load.

### 26. Profile location for a portable build

- The same fork lets a user move the profile and runtime caches to a chosen folder (`profile-move.js`, `runtime-cache.js`). A general "move my profile" option isn't wanted; a portable build is the case where profile placement matters.
- A portable build needs the profile next to the program, not a move feature: when a portable marker (or the portable target's own flag) is present, `profile-bootstrap.js` selects a `data` folder beside the executable instead of the app-data folder. Keep the existing checks there (regular directory, no symbolic link, storage-format compatibility).
- Optional one-time step: copy an existing installed profile into the portable folder. A plain copy of the profile selected at startup is enough; no location file outside the profile.
- Not scheduled. Revisit when a portable build is decided.

### 7. Picture matching still cannot align a trimmed excerpt on its own

- Trimmed excerpts that keep their sound are now found by the sound-based partial clip search, and confirmed by picture.
- What remains: excerpts without usable sound (silent or replaced audio). A picture-only search passed its test on the collection but is not offered, because it costs about 93 ms per second of video on one thread (about 44 hours with 4 threads for a 1,885 hour library).
- Decide whether that cost is acceptable, ideally as an opt-in manual action, or leave it out. Sliding-window comparison in the main picture matcher stays a larger algorithm project.

### 8. Suggested keeper rules do not prefer trusted source folders

- Keeper selection has `health` (confirmed unreadable samples), `audio`, resolution, bitrate, duration, frame rate, size and codec rules, with explanations.
- It still cannot prefer a trusted source folder when candidates are otherwise close. Weaker health signals (file smaller than its index describes, mismatched container and stream durations) were left out on purpose until their reliability is shown.
- If real libraries need it, add an optional reorderable source-path rule, disabled by default, that never changes duplicate grouping.

### 9. Keeper ranking has two implementations with no outcome test

- The keeper cascade exists in the CommonJS backend (`electron/duplicate-utils.js`) and in the renderer (`src/store.ts`). Defaults, rule names and codec order are covered by `tests/src/keybind-defaults.test.ts`, and the group summary has a parity test.
- Nothing checks that both cascades pick the same keeper and give the same reason on the same groups.
- Prefer one shared side-effect-free module if it loads in both build environments. Otherwise add an outcome test on shared fixtures.

### 11. Reproducible disk caches have no size budget

- Thumbnail and fingerprint artifacts can continue growing with every library the user processes.
- Add a configurable quota with least-recently-used eviction for data that can be regenerated.
- Eviction bounds disk use but makes revisiting cold videos slower while their thumbnails or fingerprints are rebuilt.

### 12. Undo history has no limit

- The undo and redo stacks only grow during a session. Entries are small (only the changed review fields before and after, not whole video records), so the cost is modest.
- A simple cap on the number of entries is enough; a data-size budget is not needed.
- The user-visible tradeoff is that sufficiently old actions can no longer be undone.

### 13. Session path lookups retain parallel full-library indexes

- The library registry (`electron/library-registry.js`) keeps a path set, a path-to-ID map, a path-to-identity map and two real-path maps for the loaded library. They are consistent, but each holds one entry per video.
- Consolidate them behind one record per path where lookup requirements allow it.
- The likely memory saving is modest, so include this in a broader session-state cleanup rather than performing an isolated refactor.

### 14. Distributed cache for a video reached through a file link sits beside the link

- With the experimental **Follow symbolic links and junctions** setting on and the distributed cache mode, a video reached through a file symbolic link has its cache row and thumbnails in the link's folder, not beside the real file. Folder links and junctions are not affected: their path already leads into the target folder.
- Decisions are saved safely where they are; the only effect is where they live. Opening the target folder directly does not show them.
- Moving the row beside the real file is not safe with the current cache: every scan of a folder prunes all rows in its database that the scan did not see (`pruneStaleVideosBefore`), so the target folder's next scan would delete the linked video's review decisions. About a dozen call sites also derive the cache folder from `path.dirname(video.path)` (main.js, duplicates.js, cache-folder-tracker.js).
- Do with Phase L (persistent library), which reworks where rows live and how they are pruned: route every cache lookup through one resolver that uses the real path, and prune only rows whose real folder is the scanned folder.

### 17. Play videos inside the grid

- Issue #32. A first-time user expected the large grid cards to play in place, so a decision could be made without leaving the grid. Today a card shows its frames and playback means opening Review.
- Not committed. The deliberate design is click-to-seek on frames (roadmap 2.2) with no hover-scrub. In-place playback would also add one more concurrent decode and storage reader per playing card, which conflicts with the contention described in item 1.
- If revisited: one card plays at a time, started by an explicit action, using the same player path and permission checks as Review.

### 18. Theater mode in Review

- Issue #32. Let the player grow to fill the window while the metadata and decision controls stay visible, without going full screen.
- Not committed. Review already sizes the media to the viewport (`getReviewMediaWidth`), so this is a layout option, not a new player.

### 20. ARM builds for Windows and Linux

- Not built today. The pinned FFmpeg toolchain covers `win32-x64`, `linux-x64`, `darwin-arm64` and `darwin-x64` (`config/ffmpeg-toolchain.json`), so Windows ARM and Linux ARM have no FFmpeg build, no `better-sqlite3` prebuild check and no release job.
- Viability and demand have not been recorded here. Measure demand from feedback first; each added platform adds a build in `VideoCull-FFmpeg`, a test target and a release job.

### 21. Flatpak and Flathub

- Issue #4 asks for a Flatpak; #34 tracks it. Linux releases ship an AppImage for any distribution, a .deb for Debian-based ones and an .rpm for RPM-based ones; a Flatpak would add a real installer and system-managed updates on Fedora, Linux Mint, Zorin, Pop!_OS and the Steam Deck, whose app stores are built on Flathub.
- Not committed. The AppImage, .deb and .rpm already cover every distribution, so a Flatpak adds reach through the app stores, not new capability. Taken off the roadmap (it was Phase M.1 for `2.5.0`) until the beta builds have real feedback.
- Packaging: the simplest Flathub route repackages the released .deb (or a tarball) with a pinned checksum on the Electron base app (`org.electronjs.Electron2.BaseApp`), as many Electron apps on Flathub do. Nothing is rebuilt on Flathub's builders, and the bundled FFmpeg arrives inside the package with its corresponding source already published by `VideoCull-FFmpeg`. Confirm Flathub's current policy on repackaged binaries before submitting.
- App ID must map to a domain or account we control: `app.videocull.VideoCull` (videocull.app) or `io.github.StippieDot.VideoCull`.
- Every release then needs a version and checksum update in the Flathub repository; their external-data checker can open that pull request automatically.

What the sandbox changes:

| Needed by VideoCull | In the Flatpak sandbox | Required |
|---|---|---|
| Scan any folder, recent sessions, per-drive cache | The file-chooser portal hands out document-portal paths (`/run/user/<uid>/doc/...`), which break recent sessions, real-path checks and the per-drive cache | Broad access: `--filesystem=host`, or home plus `/media`, `/run/media` and `/mnt`. Flathub accepts this for media tools with a justification |
| Delete to Trash | Works with that filesystem access | Test on the home disk and on an external drive |
| Reveal in file manager | `shell.showItemInFolder` uses the file manager's DBus service | `--talk-name=org.freedesktop.FileManager1` |
| Sleep or shut down after processing | `electron/system-power.js` runs `systemctl`, which does not exist inside the sandbox | Code change: call logind over DBus, plus `--system-talk-name=org.freedesktop.login1` |
| Keep the computer awake | `powerSaveBlocker` goes through the desktop's inhibit service | Test |
| Hardware decoding (VAAPI) | The bundled FFmpeg ships its own `libva` and loads the system's drivers; the runtime provides drivers through its GL extension | `--device=dri`, then test; NVDEC needs the NVIDIA GL extension |
| Self-update | Updates come from the Flatpak remote | Code change: detect `FLATPAK_ID` and disable the in-app updater, as for the Microsoft Store edition |
| Settings and cache | Move to `~/.var/app/<app id>/` | Acceptable; no shared profile with an AppImage or .deb install |

Proposed direction:

- First the two code changes, since they are useful on their own: logind over DBus for sleep and shut down, and turning the updater off inside a sandbox.
- Then a local Flatpak build to test filesystem access, Trash, VAAPI and session restore on an external drive, on at least two distributions.
- Submit to Flathub only after that. The Linux notes in the README gain a Flatpak line when it ships.

### 28. Duplicate results follow-ups

Small gaps left after stored duplicate results and partial clips shipped:

- A change made less than 1.5 seconds before the app closes is not saved, because stored results are written with a debounce and not flushed on quit.
- Suggested keepers restored from a stored result before metadata finishes are not ranked again when the metadata arrives.
- Verification and run statistics are not stored with the results, so a restored result shows none.
- The setting "Duration tolerance" was never renamed to describe what it does ("Length difference allowed").

### 27. Take the better footage from a fully-inside clip

- Partial clips suggest keeping the longest video and deleting a clip that lies fully inside it, also when the clip has the better picture (for example a 1080p scene inside a 480p full recording). The row says so, but deleting the clip still loses that quality for its stretch.
- Once bookmark clips can join segments into one video (roadmap: Clips), investigate replacing the longest video's stretch with the better clip's footage: the partial clip search already knows where the clip sits on the longest video's timeline, to within a word of sound (about 0.12 s).
- Open questions: matching resolution, frame rate and audio across the joined parts (re-encode or not), and how to show the result before the originals are marked.

### 32. A replacement file with the same size and modified time keeps the old review decision

- The cache keeps a video's review state while its path, size and modified time are unchanged (the upsert in `electron/cache.js`; `mergeVerifiedScan` in `src/verifiedScan.ts` follows the same rule). A different file put in its place with an identical size and modified time inherits the old Keep or Delete decision, and **Delete all** deletes it.
- The delete identity check does not catch this: it compares against the identity the scan recorded, which is already the replacement's.
- Rare in practice: the realistic case is the same file copied back with its date kept, where keeping the decision is correct.
- Fix: store a stronger identity in the cache (creation time and file ID on disk) and reset review state when it changes. That is a cache schema change affecting every scan; check first whether cloud-mounted drives report these fields reliably.

### 37. Two running copies can share one profile on macOS and Linux

- `electron/edition-guard.js` only guards the packaged Windows app, and there is no single-instance lock. Starting VideoCull twice on Linux, or with `open -n` on macOS, runs two processes on the same settings and cache. They could overwrite each other's changes; this was not tested.
- Proposed direction: use Electron's `requestSingleInstanceLock` and bring the running window to the front.

### 38. macOS menu, shortcut and shutdown gaps

None of these were tried on a Mac.

- `electron/app-menu.js` has no Window menu, so `Cmd+W` and `Cmd+M` probably do nothing.
- The shortcut list shows `Alt` where the documentation says Option, and `F11` for fullscreen (`src/keybinds.ts`). Check which fullscreen shortcut macOS really uses.
- **Shut down after processing** controls System Events through `osascript` (`electron/system-power.js`), but the app declares neither `NSAppleEventsUsageDescription` nor the Apple Events entitlement. macOS probably refuses it, and the error only reaches the log while VideoCull closes. Sleep is not affected.

### 39. Linux and network folder behaviour to verify

- Electron does not report the pointer position on Wayland, so opening a neighbouring title bar menu by pointing at it is not expected to work there. Clicking works. X11 is untested.
- HEVC is treated as playable on every system (`src/utils.ts`), while on Linux it depends on the graphics driver, so Review may show a playback error more often there.
- The identity check before a delete compares file number and creation time. Network mounts on macOS and Linux that do not keep these stable may refuse a delete with "File changed since it was scanned".

## Recommended order

1. Diagnose and fix the silent duplicate and partial-clip pre-check exits on large mounted sessions (item 31).
2. Add shared I/O-aware admission across media-analysis pipelines (item 1).
3. Reduce renderer peak memory for very large sessions (item 4).
4. Narrow high-volume IPC and cache payloads where measurements justify the contract work (item 6).
4a. Decide the photo-support scope question (item 22) before anyone adopts code from the contributor's branch.
4b. Items 29 and 30 together, after the import prototype measures open time and file size.
4c. Fix the drive keys and the trash folder scan (items 33 and 34); both are small and affect the background rescan.
5. Address lower-priority resource bounds, duplicate matching, keeper, and maintenance improvements as demand justifies them. Items 12 and 28 are small and independent.

## Resolved issues

These entries retain a compact audit trail for issues removed from the active backlog after verification.

| Issue | Former problem | Fixed |
| --- | --- | --- |
| Pictures in the What's New window | What's New highlights showed only text and icons without theme-aware previews. | What's New window visuals, 16-12-2026 |
| No summary of changes after an update | The only place to read about an update was the full release notes on GitHub. | What's New window, 03-12-2026 |
| Renderer media-pipeline crash | A development run recorded a renderer crash (`STATUS_BREAKPOINT`) while playback and metadata work overlapped. | Never reproduced again; removed 03-12-2026 |
| Duplicate results not persisted between launches | Finished duplicate groups were lost when the app closed. | Stored results with settings-based invalidation, restored after the scan (commits `5bb21d9` to `16c4c79`) |
| FFprobe had no per-file timeout | A malformed or slow video could occupy a metadata worker indefinitely. | `media-process.js` probes now time out after 120 seconds; found fixed 03-12-2026 |
| Missing resumable processing pause | Metadata, thumbnail, exact-hash, fingerprint, and duplicate comparison work could only be cancelled, losing the active queue. | 20-09-2026 in `0ab12b2` |
| Unclear permanent-delete fallback | Recycle Bin failures showed only a count before offering irreversible deletion. | 20-09-2026 in `3aad992` |
| Field-aware visible-list invalidation | Small media updates unnecessarily rebuilt and resorted the full visible library. | 01-06-2026 in `38794fe` |
| Scan-progress throttling | Folder scans emitted a renderer progress update for every discovered video. | 01-06-2026 in `ba91332` |
| Slow work-queue removal | Hot processing loops repeatedly used `queue.shift()`, causing avoidable array reindexing. | 01-06-2026 in `ba91332` |
| One-at-a-time fingerprint queries | Duplicate startup fetched fingerprint rows with too many small database queries. | 01-06-2026 in `ba91332` |
| One-at-a-time metadata writes | Metadata results were committed one video at a time instead of in transactions. | 09-06-2026 in `f5edad9` |
| Heavy renderer media-batch updates | Metadata and thumbnail batches triggered unnecessary merging and full-view recomputation. | 01-06-2026 in `38794fe` |
| Repeated sidebar aggregate calculations | Sidebar totals and ranges repeatedly rescanned the full video library. | 09-06-2026 in `9fb111f` |
| Grid recomputation | Grid rows, groups, and selection lookups were rebuilt more often than necessary. | 09-06-2026 in `9fb111f` |
| Review-mode recomputation | Review mode used several passes to rebuild scope lookups and progress summaries. | 09-06-2026 in `9fb111f` |
| Unwindowed duplicate results | The duplicate screen rendered every result group and card at once. | 02-06-2026 in `8737000` |
| Orphan cache and fingerprint data | Renamed, moved, or removed videos could leave stale database and thumbnail records. | Added 16-06-2026 in `8431894`; made opt-in 17-06-2026 in `c715531` |
| Conservative scanner throughput | File stat work was largely serial and slowed scans of very large libraries. | 10-06-2026 in `c82deb9` |
| Module-level duplicate scroll state | Duplicate-list scroll position lived in fragile module-level state. | 01-06-2026 in `420015f` |
| Missing ignored-pairs management | Ignored duplicate pairs could only be restored during the short undo window. | 01-06-2026 in `0e709d0` |
