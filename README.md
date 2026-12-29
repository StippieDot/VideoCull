<div align="center">

<h1 align="center"><sub><img src="src/assets/videocull-icon.png" alt="" width="36" height="36" /></sub> VideoCull</h1>

<p align="center">See what is inside a video folder before deciding what stays.</p>

<p align="center">
  <a href="https://videocull.app/">Website</a> ·
  <a href="https://docs.videocull.app/">Documentation</a> ·
  <a href="#download">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Keyboard Shortcuts</a> ·
  <a href="#building-from-source">Build from Source</a> ·
  <a href="#support-development">Support</a>
</p>

<p align="center">
  <a href="https://github.com/StippieDot/VideoCull/actions/workflows/test.yml"><img src="https://github.com/StippieDot/VideoCull/actions/workflows/test.yml/badge.svg" alt="CI passing"></a>
  <a href="https://github.com/StippieDot/VideoCull/releases"><img src="https://img.shields.io/github/v/release/StippieDot/VideoCull?label=latest" alt="Latest release"></a>
  <a href="https://github.com/StippieDot/VideoCull/commits/main"><img src="https://img.shields.io/github/last-commit/StippieDot/VideoCull" alt="Latest commit"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/StippieDot/VideoCull" alt="License"></a>
  <a href="https://github.com/StippieDot/VideoCull/releases"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6" alt="Platform"></a>
  <a href="#support-development"><img src="https://img.shields.io/badge/Support-30363D?logo=githubsponsors&logoColor=EA4AAA" alt="Support"></a>
</p>

</div>

VideoCull is a free, open-source app for Windows, macOS and Linux for local video collections that are too large or messy to review file by file: downloaded videos, old archives and backups, external drives, screen recordings, and camera footage. It samples several frames from every video and lays them out in a grid, so you can identify clips without opening each one.

Make Keep, Delete, and Skip decisions from the grid or sortable Details list view, or work through a focused keyboard queue. Play and scrub uncertain clips inside the app, compare two videos side by side with synchronized playback, add ratings or favorites, and find exact copies, visually similar videos, and partial clips.

The workflow stays local. Marking Delete only changes the review state. Files move to the Recycle Bin (Trash on macOS and Linux) when possible after you inspect and uncheck or confirm them in a folder-grouped delete dialog.

---

## See VideoCull

| Browse the grid | Review uncertain clips |
| --- | --- |
| ![VideoCull grid view in dark and light themes showing videos as multi-frame thumbnail strips](docs/readme/product-overview.webp) | ![VideoCull thumbnail and playback review views using Blender Open Movie footage](docs/readme/review-workflow.webp) |

| Compare likely duplicates | Spot partial clips |
| --- | --- |
| ![VideoCull duplicate review comparing Blender Open Movie files and suggested keepers](docs/readme/duplicate-review.webp) | ![VideoCull Partial Clips showing shared timelines, sound and picture match scores, and suggested keepers](docs/readme/partial-clips.webp) |

Demo footage shown in these screenshots includes [Blender Open Movies](https://studio.blender.org/films/), used under their applicable Creative Commons Attribution licenses. See [Media credits](https://docs.videocull.app/reference/media-credits).

---

## Download

<a href="https://apps.microsoft.com/detail/9NG9Z0CL73PC?referrer=appbadge&amp;cid=videocull_github&amp;mode=full" target="_blank" rel="noopener noreferrer">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://get.microsoft.com/images/en-us%20light.svg" />
    <img src="https://get.microsoft.com/images/en-us%20dark.svg" alt="Get VideoCull from Microsoft" width="200" />
  </picture>
</a>

VideoCull requires 64-bit Windows 10 version 22H2 (build 19045) or Windows 11. The Microsoft Store edition is installed and updated by Microsoft Store.

For a direct installation, download `VideoCull.Setup.<version>.exe` from [GitHub Releases](https://github.com/StippieDot/VideoCull/releases). It installs for the current user without administrator rights and lets you choose the install location and shortcuts. Because the direct installer is not code-signed yet, Windows may show a SmartScreen prompt on first launch; click **More info**, then **Run anyway** if you downloaded it from the official repository.

### macOS and Linux (beta)

Download `VideoCull-<version>-arm64.dmg` (Apple silicon), `VideoCull-<version>-x64.dmg` (Intel Mac), `VideoCull-<version>-amd64.deb` (Ubuntu, Debian, Linux Mint and other Debian-based Linux), `VideoCull-<version>-x86_64.rpm` (Fedora and other RPM-based Linux) or `VideoCull-<version>-x86_64.AppImage` (any Linux) from [GitHub Releases](https://github.com/StippieDot/VideoCull/releases). These builds are new and tested by the community; please [report problems](https://github.com/StippieDot/VideoCull/issues).

- FFmpeg comes with VideoCull, as on Windows. Linux needs glibc 2.31 or newer (Ubuntu 20.04, Debian 11, Fedora and later).
- The macOS app is not notarized yet. After moving it to Applications, run `xattr -cr /Applications/VideoCull.app` once, or allow it under **System Settings > Privacy & Security**. It does not update itself; download new versions from GitHub Releases.
- On Debian-based Linux, install the .deb with `sudo apt install ./VideoCull-<version>-amd64.deb`; on Fedora, install the .rpm with `sudo dnf install ./VideoCull-<version>-x86_64.rpm`. VideoCull then appears in the app menu, and updates install after asking for your password. If you turn on hardware acceleration (Settings > Processing) on Fedora, install the graphics drivers from RPM Fusion: Fedora's standard drivers leave out H.264 and HEVC, so VideoCull decodes those videos in software. On other Linux, make the AppImage executable (`chmod +x`) and run it. If it does not start, run it with `--appimage-extract-and-run`. All Linux packages check GitHub Releases for updates.

The Windows direct-download edition checks GitHub Releases for updates. Both editions share `%APPDATA%\VideoCull`, including settings, review decisions, databases, and the default thumbnail cache. Run only one edition at a time and keep both updated before switching. After confirming the Store edition works, you can uninstall the direct edition without deleting the shared profile or cache.

---

## Features

### Library (Grid and Details List View)

Browse your videos as multi-frame thumbnail cards in **Grid view** or switch to **List view** (Details list view) for a sortable table, then triage without opening every file.

- **Grid and Details list views**: switch from the top bar; List view offers resizable, toggleable columns (**Name**, **Folder**, **Status**, **Date**, **Duration**, **Size**, **Resolution**, **Codec**, **FPS**, **Bitrate**, **Type**, **Fav**, **Rating**, **Actions**), column header sorting, separate sort/grouping state from Grid view, and at-a-glance status rows
- **Workspace switcher and collapsible sidebar**: switch between **Library**, **Duplicates**, and **Clips** with live counts, or collapse the sidebar to a compact icon rail
- **Docked Folder Explorer**: browse a searchable tree of subfolders and roots with counts and sizes, filter to any folder or root-only files, and act on folders from the context menu
- **Top-bar sorting, grouping, and sizing**: sort videos (name, size, duration, date, rating, resolution, or FPS, plus status, codec, bitrate, type, and folder in List view), group by subfolder, sort folders by name, size, or **Unreviewed** count, and adjust card size (`Ctrl++` / `Ctrl+-`) or visible columns
- **Search and filter**: search by filename or path (`Ctrl+F`) and filter by exact status, resolution (`4K+`, `1440p`, `1080p`, `720p`, `SD`), minimum rating, favorites, tags, compatibility, duplicates, file size, and duration
- **Keyboard triage**: navigate cards or rows with arrow keys, `Home`, and `End`, open Review with `Enter` (`Ctrl+Enter` externally), and mark focused or selected videos directly with Keep, Delete, Skip, Reset, favorite, and rating shortcuts
- Codec, resolution, FPS, favorite, rating, and compatibility badges
- **Tags**: your own coloured labels on videos added with a click or `Shift+1`-`Shift+9` in the grid, on a selection or in Review, and usable as a filter
- Drag across cards or `Shift`-click to select ranges for batch actions, with Keep, Delete, Skip, Reset, Clear, **Compare 2** (for 2 selected videos), and Regenerate Thumbnails and Metadata
- Mark all the short videos in the current view for deletion at once, from the Actions menu or the small button beside the Duration filter, with a preview and one Undo
- Right-click quick actions for videos and folders, including reveal/copy-path, status changes, and thumbnail regeneration
- Per-folder Review button to scope review mode to one folder
- Drag and drop folder opening, multi-directory sessions, and removing one folder without a rescan
- Drag video cards (from the filename/info area) or list rows out to Finder, Explorer, or your file manager to copy files while keeping VideoCull in sync (selected items drag together)
- Folders you have opened before appear at once and are checked for changes in the background
- Recent sessions with timestamps: every loaded folder plus the **Include subfolders** choice, and a session whose drive is unplugged stays listed as unavailable
- Optionally reopen the last session at startup
- Optionally follow symbolic links (and junctions on Windows) while scanning (experimental)
- Folder-grouped delete staging dialog (**Delete marked videos**) to filter, check or uncheck folders and files, or unmark individual items before deleting
- Privacy screen toggle (`Shift+Esc`)

### Review Mode

Fullscreen, one at a time, keyboard first.

- Thumbnail strip with dynamic aspect ratio (drag the preview or playing video out to Finder, Explorer, or your file manager to copy the file)
- In-app player with mouse wheel and trackpad scrubbing (`Alt`/`Option` for 4x faster, `Shift` for 0.1x fine scrubbing), configurable skip length, pause and resume in place, playback speed, loop playback (current video or all videos), bookmarks, and global mute
- **Reveal** button in the action bar to open the current video in your file manager
- Ratings and favorites directly on the current video, with keys for both
- Review summary with pending counts and delete totals
- Next-undecided navigation for skipping videos you've already handled
- Direct card opening that starts on the chosen video while preserving the filtered navigation scope
- External player handoff for files the built-in player should not play, or for every video with **Always open videos in external player**
- Preview and playback layouts adapt to normal, maximized, and high-resolution displays
- Undo any decision before you commit the final delete

### Side-by-Side Compare

Compare two videos side by side from a 2-video selection in the Library (**Compare 2**), from a duplicate group (**Compare**), or from a partial clip card (**Compare**).

- Synchronized playback (`Space`), shared scrubber and `Left`/`Right` seeking, single-frame stepping (`,` and `.`), and playback speed (`0.25x` to `2x`)
- Audio solo switching (`A`, `B`, or `M` to mute both), side swapping (`S`), and manual or automatic time offset controls (partial clips open aligned to the matching stretch)
- Quality highlights on resolution, bitrate, and FPS, candidate dropdowns for groups of 3 or more, per-pane status toggles, and **Keep A · Delete B**, **Keep Both**, or **Keep B · Delete A** decisions with one Undo

### Duplicate Review

Find likely duplicates across all loaded videos or just the current filtered view, then work through them with suggested keepers instead of starting from scratch.

- Exact-copy detection with full-file SHA-256 hashing, whatever the filenames say
- Two visual comparison methods: pHash (strict, few false positives) and visual similarity (catches more alternate encodes and resized copies, with more false positives)
- Adjustable similarity threshold and sample count; results below roughly 95% deserve careful review
- Optional mirrored-copy comparison, and matches for copies with black bars, a start shifted by a moment, or damaged stretches
- Optional **Find Partial Clips**: finds videos that contain part of another, such as an excerpt of a longer recording or a compilation, by comparing sound and then pictures. Copies and excerpts of one video share a card, each placed on the longest video's timeline with what it is missing, and the list can be filtered by kind and sorted by shared length, similarity, size or space to free
- **Compare** button on duplicate groups and partial clip cards opens two videos side by side in Compare view (automatically aligned for partial clips)
- Groups come back when you reopen a session
- Suggested keeper priority based on resolution, bitrate, duration, FPS, file size, and codec
- Protection rules for videos already marked Keep or Skip
- Manual keeper overrides and "Not a match" ignored-pair handling that survives reruns
- Right-click actions for duplicate rows and groups, including keeper selection, exclusion, and group dismissal
- Optional "run after scan" mode for duplicate detection
- Never deletes automatically: selected copies are marked Delete and wait for the normal confirmed delete action

Frames are compared at matching points in each file, so duplicate groups do not include clips cut from a longer video. Find Partial Clips lists those separately; it is off by default (Settings > Duplicates). Its suggested keeper is experimental and can be turned off: a video is only suggested for deletion when the keeper has all of its footage, since an excerpt is not otherwise interchangeable with its source.

### Thumbnail Generation

- **Configurable frame count**: 1, 2, 4, 6, or 9 thumbnails per video (default: 6)
- **Short videos**: videos under a length you choose (10 seconds by default) get a single thumbnail
- **Play from a frame**: `Ctrl`/`Cmd`+click a frame in the grid, or click one in Review, to start playback at that moment
- **Intro skip**: first frame offset by a configurable delay to avoid black fades (default: 3s)
- **Fewer black frames**: a frame that comes out almost black is replaced by a clearly brighter moment from the same part of the video, when there is one
- **Parallel processing**: RAM and CPU-aware auto-detect, or set manually up to 32 processes, shared by every processing job, with a lower limit per hard disk on Windows and priority for playback
- **Cached**: already-processed videos are skipped on rescan when their thumbnail set is complete
- **Hardware acceleration**: optional GPU decoding (beta)
- **Queued runs and unattended completion**: duplicate, partial clip, and larger thumbnail runs can wait in a queue behind active work (manageable from the title bar status popover), the PC stays awake while VideoCull processes, and **Actions › When Processing Finishes** waits for the queue before sleeping or shutting down
- **Rebuild warning**: changing thumbnails per video warns when existing thumbnail sets may need to be rebuilt

### Cache

Progress lives in SQLite databases under the configured cache location.

- Three location modes: Centralised (default), Per-drive, Distributed (`.videocull` next to your files)
- Old flat-root DBs and legacy `.video-cull-cache.json` files are migrated automatically on first scan
- Status, ratings, favorites, bookmarks, metadata, and thumbnails survive rescans
- Cache location changes can migrate existing cache data instead of forcing a fresh start
- Cache and thumbnail files for deleted videos are cleaned up with the delete action
- Stale-cache cleanup and empty-folder cleanup are opt-in maintenance actions

### Export

Generate an HTML report from Settings or the app menu, scoped to all loaded videos or just the current filtered results, grouped by folder with separate Keep/Delete/Pending/Skipped sections.

---

## Keyboard Shortcuts

On macOS, use `Cmd` where these tables say `Ctrl`.

### Grid and General

| Shortcut | Action |
|----------|--------|
| `Ctrl + O` | Open folder |
| `Ctrl + F` | Search loaded videos (customizable) |
| `F5` | Rescan |
| `Ctrl + Z` | Undo |
| `Ctrl + Backspace` | Send marked videos to the Recycle Bin or Trash |
| `Ctrl + E` | Reveal in Explorer, Finder, or file manager |
| `Ctrl + +` / `Ctrl + -` | Larger or smaller cards |
| `Ctrl + K` | Find a command, folder or video |
| `F11` | Toggle fullscreen |
| `?` | Keyboard shortcuts reference |
| `Shift + Esc` | Toggle privacy screen |
| `Arrow keys` / `Home` / `End` | Move focus in Library Grid or List view |
| `Enter` / `Ctrl + Enter` | Open focused video in Review / external player |
| `K` / `D` / `S` / `R` / `V` / `=` / `-` | Mark focused or selected videos directly in Library |
| `T` | Find or create a tag for focused or selected videos |
| `Shift+1`-`Shift+9` | Add or remove one of your first nine tags |

### Review Mode

| Shortcut | Action |
|----------|--------|
| `K` | Keep |
| `D` | Mark for deletion |
| `S` | Skip |
| `Z` | Undo |
| `V` | Toggle favorite |
| `T` | Find or create a tag |
| `Shift+1`-`Shift+9` | Add or remove one of your first nine tags |
| `=` / `-` | Raise / lower the rating by one star |
| `Space` | Play / pause |
| `Left` / `Right` | Previous / next video, or scrub by the skip length (5s by default) while playing |
| `Tab` | Next undecided video |
| `Enter` | Play in-app, or go back to the thumbnails while playing |
| `Ctrl + Enter` | Open in external player |
| `B` | Drop bookmark |
| `[` / `]` | Playback speed down / up |
| `Scroll` / `Alt + Scroll` / `Shift + Scroll` | Scrub timeline over playing video (1x / 4x / 0.1x) |
| `Esc` | Stop / exit review |

### Compare View

| Shortcut | Action |
|----------|--------|
| `Space` | Sync play / pause both |
| `Left` / `Right` | Seek backward / forward 5s |
| `,` / `.` | Step backward / forward 1 frame |
| `A` / `B` / `M` | Audio solo A / B / mute both |
| `S` | Swap left and right videos |
| `Esc` | Close offset popover / exit compare |

Review shortcuts are customizable in Settings.

---

## Settings

| Setting | Options | Default |
|---------|---------|---------|
| Language | Auto (system) / English / Japanese | Auto (system) |
| Cache location | Centralised / Per-drive / Distributed | Centralised |
| Thumbnails per video | 1, 2, 4, 6, 9 | 6 |
| Default card scale | 0.5x - 2.0x | 1.0x |
| Default sort | Name / Size / Date / Duration / Rating / Resolution / FPS (plus Status, Codec, Bitrate, Type, Folder in List view) | Name |
| Group by folder | On / Off | On |
| Always open videos in external player | On / Off | Off |
| Keep Review playback controls visible | On / Off | Off |
| Skip length in Review | 2 / 5 / 10 / 15 / 30 seconds | 5s |
| Scrub video with mouse wheel | On / Off | On |
| Wheel scrubbing sensitivity | 0.25x - 4.00x | 1.00x |
| Reverse wheel scrubbing direction | On / Off | Off |
| Reopen the last session at startup | On / Off | Off |
| Follow symbolic links (experimental) | On / Off | Off |
| Parallel FFmpeg processes | Auto (RAM + CPU aware) / 1 / 2 / 3 / 4 / 6 / 8 / 12 / 16 / 24 / 32 | Auto |
| Limit each FFmpeg process to 1 CPU thread | On / Off | On |
| Intro skip delay | 0 - 60 seconds | 3s |
| Hardware acceleration | On / Off | Off |
| Keep the PC awake while processing | On / Off | On |
| Auto-clean stale cache after scan | On / Off | Off |
| Remove empty folders after deleting videos | On / Off | Off |
| Rescan in the background after delete | On / Off | Off |
| Auto updates | On / Off | On |
| Feature toggles | Ratings, favorites, tags | On |
| Keyboard shortcuts | Any key or combination | K / D / S / Z / Space |

Settings also includes a search box at the top to filter options and keyboard shortcuts across every tab, and Duplicate detection has its own tab with options for comparison method, similarity threshold, sample count, scope, keeper priority, ignored matches, sampling windows, and retry behavior.

---

## Supported Formats

VideoCull generates thumbnails and metadata with FFmpeg, so it can inspect many common video formats.

The built-in player is intended for compatible web-playable media such as `.mp4`, `.webm`, `.mov`, `.mkv`, `.m4v`, and `.ogv` when the underlying codecs are supported. Legacy or unsupported formats such as `.avi`, `.wmv`, `.asf`, `.flv`, `.ts`, `.mts`, and `.mpeg` open in your default system player instead.

---

## Known Issues and Feedback

- The first scan of a folder can be very slow on some cloud-mounted drives, confirmed on mounted Google Drive setups; later opens show the cached videos at once. See [issue #2](https://github.com/StippieDot/VideoCull/issues/2).
- macOS and Linux builds are in beta.

Found a bug or something that is not obvious in the workflow? [Open an issue](https://github.com/StippieDot/VideoCull/issues). Reports from large, messy collections are especially useful.

---

## Support development

VideoCull is free and open source, and it is developed and maintained by one person, without a company or investor behind it. There are no subscriptions, ads, tracking, accounts, or features held back to push you to pay.

If it saves you time and you want to help keep development going, these are the options:

- **Microsoft Store:** [buy VideoCull on the Microsoft Store](https://apps.microsoft.com/detail/9NG9Z0CL73PC). This is the most direct way to support the project.
- **GitHub Sponsors:** [sponsor StippieDot on GitHub](https://github.com/sponsors/StippieDot).
- **PayPal:** [send a donation on PayPal](https://paypal.me/stippiedot).

Financial support is appreciated but entirely optional. You can also help by starring the repository, [reporting problems](https://github.com/StippieDot/VideoCull/issues), sharing VideoCull with people who manage large video collections, or contributing code. More about the project is on the [website](https://videocull.app/).

---

## Building from Source

Requires Node.js 24 LTS and npm 11.19.0 or newer. `npm ci` also downloads the pinned FFmpeg and FFprobe build for your platform into `vendor/ffmpeg/<platform>-<arch>` and checks its SHA-256.

If `npm --version` is below 11.19.0, run `npm install --global npm@11.19.0` before `npm ci`.

```bash
git clone https://github.com/StippieDot/VideoCull.git
cd VideoCull
npm ci
npm run dev
```

| Command | Description |
|---------|-------------|
| `npm run dev` | Vite + Electron with hot reload |
| `npm run test:ci` | IPC contract check, test TS compile, and full coverage run |
| `npm run test:e2e` | Build the renderer and run the Electron Playwright regression flows |
| `npm run package` | Full build + Windows installer (NSIS) |
| `npm run package:mac` | Full build + macOS disk images (run on a Mac) |
| `npm run package:linux` | Full build + Linux AppImage, .deb and .rpm (run on Linux) |

Development documentation: [Roadmap](engineering/roadmap.md), [architecture](engineering/architecture/README.md), and [backlog](engineering/backlog.md).

Development sessions use a separate `VideoCull-dev` profile (`%APPDATA%` on Windows, `~/.config` on Linux, `~/Library/Application Support` on macOS), so local settings and cache do not mix with the packaged app. See [Building from source](https://docs.videocull.app/reference/building-from-source) for Store packaging, native-module rebuilds, and the full command list.

---

## Stack

[Electron](https://www.electronjs.org/) - [React](https://react.dev/) - [Video.js](https://videojs.com/) - [FFmpeg](https://ffmpeg.org/) - [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) - [Zustand](https://github.com/pmndrs/zustand) - [TypeScript](https://www.typescriptlang.org/) - [Vite](https://vitejs.dev/)

---

## Star History

<a href="https://www.star-history.com/?repos=StippieDot%2FVideoCull&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=StippieDot/VideoCull&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=StippieDot/VideoCull&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=StippieDot/VideoCull&type=date&legend=top-left" />
 </picture>
</a>

---

## License

[GNU Affero General Public License v3.0](LICENSE), with an [additional permission for extensions](EXTENSION-PERMISSION.md) that lets separate extension modules use other license terms.

VideoCull bundles FFmpeg and FFprobe, licensed under the GNU GPL version 3 or later. They are built from source in [VideoCull-FFmpeg](https://github.com/StippieDot/VideoCull-FFmpeg), whose releases include the complete corresponding source. **Settings › About › Third-party notices** lists every bundled component and its license.
