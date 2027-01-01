# Changelog

All notable changes to VideoCull will be documented here.

## [Unreleased]

### Changed
- **Duplicates and Clips open videos like the Library**: clicking a row or gallery card opens the video in Review on its thumbnails, with only the videos of that group or entry to step through. **Play** opens videos the built-in player cannot play in your external player, and **Open in Review** is in the right-click menu.
- **No double menu items**: the right-click menu of a video leaves out **Play** when that would open the external player, as **Open in external player** already does.
- **Trackpad scrubbing follows your fingers**: swiping right over the playing video in Review now moves forward and swiping left moves back.
- **Scrubbing wraps around while looping**: with **Loop** on, scrolling past the end of a video continues from the start, and scrolling back past the start continues from the end.
- **Menus open as you point at them**: once a menu in the Windows and Linux menu bar is open, moving to another one opens it without a second click.
- **Rescanning keeps your videos on screen**: **F5** now checks the loaded folders in the background instead of clearing the view, and running jobs and the queue continue. Duplicate results stay on screen; videos that were removed or changed leave them.
- **Processing shares one limit and respects your drives**: thumbnails, file details, duplicate fingerprints, exact-match hashing and partial clip sound reading now share the **Parallel FFmpeg processes** limit instead of each using it separately. On Windows, each hard disk is read by at most two jobs at once while solid state drives keep the full limit, work waiting for a busy hard disk no longer holds up other drives, and playing a video pauses new work on that drive until playback stops reading.

### Added
- **Japanese**: VideoCull is now available in Japanese, including its menus, dialogs, notifications and exported reports. It follows your system language; choose another under **Settings > General > Language**. The in-app documentation and What's New stay in English. The Japanese translation is made and checked by the community. Please [report mistakes](https://github.com/StippieDot/VideoCull/issues).
- **Always open videos in external player**: an optional setting under **Settings > Grid & review** that makes Play open your system's default player in the Library, Review, Duplicates and Clips. `Ctrl`+click Play uses the built-in player instead. With the setting off, `Ctrl`+click on Play now opens the external player in Review, Duplicates and Clips too, as it already did in the Library.
- **Rescan in the background after delete**: an optional setting under **Settings > Library & cache** that checks all loaded folders after a delete, so files moved or removed outside VideoCull disappear and new ones appear.
- **Reverse wheel scrubbing direction**: a setting under **Settings > Grid & review** that swaps which way scrolling up and down moves through the video.
- **Fewer black thumbnails**: when a thumbnail frame comes out almost black, VideoCull tries a few other moments in the same part of the video and keeps a clearly brighter one, falling back to the original frame. Applies to new and regenerated thumbnails.
- **Tags**: label videos with your own coloured tags. Click a tag in the bar under the video in Review, in the selection bar or in a card's right-click menu, press `Shift+1` to `Shift+9` for your first nine tags, or press `T` to find or create one. Tagging a whole selection is one undoable step. The sidebar shows each tag with its number of videos, filters the Library to videos carrying every chosen tag or to untagged videos, and opens **Manage tags**, where you create, rename, recolour, reorder, merge and delete tags. Tags are stored with each folder's cache, so they survive rescans, and tags found in a folder from another profile or computer are offered back instead of being added silently. Tags can be turned off under Optional features.

### Fixed
- **Find Duplicates works after removing a folder**: removing one of several folders from the session no longer makes **Find Duplicates** and **Find partial clips** fail for the folders that are still open.
- **One missing file no longer stops Find Duplicates**: a video that was removed outside VideoCull, or that cannot be read, is skipped and the result says how many were. Before, the whole search failed.
- **Changing the cache location copes with unavailable folders**: a deleted video folder is no longer created again as an empty folder, and one unplugged drive no longer blocks the change for all other folders. The cache of such a folder moves the next time you open it, with your decisions.
- **Dates follow your regional format**: dates in Review, the list and exported reports were always written the Dutch way in English, and in Japanese reports too.
- **No more unreadable `._` videos from Mac drives**: the hidden companion files macOS writes next to videos on exFAT and network drives are left out.
- **Clearer playback errors**: when the built-in player cannot decode a video, it shows the reason it was given instead of always blaming the audio codec.
- **Settings are saved reliably**: overlapping settings changes can no longer overwrite each other, a change made while VideoCull starts can no longer replace your saved settings with defaults, a failed save shows **Settings not saved** instead of being lost silently, and a damaged settings file is kept and reported at startup with a choice to **Restore last good settings** or **Start with defaults**, instead of being replaced by defaults. Settings you choose not to restore are kept in a separate file.

## [2.8.1] - 2026-12-17

A fix for the Duplicates workspace, on top of everything in 2.8.0. If you are updating from 2.7.0 or earlier, the highlights below are new for you.

### Fixed
- **Duplicates list stayed blank after a run**: opening **Duplicates** before any results existed and then running **Find Duplicates** could finish without showing any groups until the app was restarted. The results list now appears as soon as the run completes.
- **Duplicates empty state off-centre**: the "Find duplicate videos", scanning and "No duplicate groups found" messages now fill the whole Duplicates workspace and are centred, instead of sitting against the left edge.

### Changed
- **What's New for people catching up**: when updating from a version older than 2.7.0, the 2.7.0 highlights now appear on one page after the 2.8.0 tour, instead of as five separate steps.

### Also in this update (from 2.8.0)
- **Compare two videos side by side** with synchronized playback, frame stepping, audio switching and automatic alignment for partial clips.
- **Details list view, folder explorer and workspace tabs.** Switch between thumbnail cards and a sortable details table, browse subfolders in a docked tree, collapse the sidebar to an icon rail and move between **Library**, **Duplicates** and **Clips**.
- **Review deletes before they happen.** A folder-grouped delete dialog lets you filter, uncheck or unmark individual videos before moving them to the Recycle Bin or Trash.
- **Folders open at once, and jobs queue cleanly.** Cached folders appear right away while changes are checked in the background, and duplicate, partial clip and thumbnail runs can wait behind active work.
- **Scrub with the wheel and loop videos.** Scrub Review playback with the mouse wheel or trackpad (with fast and fine speed keys), and loop the current clip or all videos from the player bar.
- **Upgraded light theme.** Higher-contrast light surfaces, cards, workspace tabs and controls across every view.
- **Searchable settings, resolution filters and file-manager actions.** Search settings and shortcuts across every tab, filter the Library by resolution, sort folders by unreviewed count, drag videos out to your file manager, or click Reveal in Review.

The full list of 2.8.0 changes is in the [2.8.0 release notes](https://github.com/StippieDot/VideoCull/releases/tag/v2.8.0).

## [2.8.0] - 2026-12-17

Side-by-side comparison, a Details list view, a docked folder explorer, folder-grouped delete staging, faster cached startup, and queued jobs.

- **Compare two videos side by side** with synchronized playback, frame stepping, audio switching and automatic alignment for partial clips.
- **Details list view, folder explorer and workspace tabs.** Switch between thumbnail cards and a sortable details table, browse subfolders in a docked tree, collapse the sidebar to an icon rail and move between **Library**, **Duplicates** and **Clips**.
- **Review deletes before they happen.** A folder-grouped delete dialog lets you filter, uncheck or unmark individual videos before moving them to the Recycle Bin or Trash.
- **Folders open at once, and jobs queue cleanly.** Cached folders appear right away while changes are checked in the background, and duplicate, partial clip and thumbnail runs can wait behind active work.
- **Scrub with the wheel and loop videos.** Scrub Review playback with the mouse wheel or trackpad (with fast and fine speed keys), and loop the current clip or all videos from the player bar.
- **Upgraded light theme.** Higher-contrast light surfaces, cards, workspace tabs and controls across every view.
- **Searchable settings, resolution filters and file-manager actions.** Search settings and shortcuts across every tab, filter the Library by resolution, sort folders by unreviewed count, drag videos out to your file manager, or click Reveal in Review.

### Added
- **Side-by-side Compare view**: compare two videos side by side from a 2-video selection in the Library (**Compare 2**), from a duplicate group (**Compare**), or from a partial clip card (**Compare**, which opens aligned to the matching stretch). Synchronized playback (`Space`), seeking (`Left`/`Right` and a shared scrubber), single-frame stepping (`,` and `.`), playback speed (`0.25x` to `2x`), audio solo switching (`A`, `B`, or `M` to mute), side swapping (`S`), and manual or automatic time offset controls let you judge copies frame by frame. Each pane highlights the stronger resolution, bitrate and frame rate, lets you swap candidates when comparing a group of 3 or more, and applies **Keep A · Delete B**, **Keep Both**, **Keep B · Delete A** or individual statuses with one Undo.
- **Details list view and Library keyboard triage**: switch the Library between **Grid view** and **List view** from the top bar. List view shows resizable, toggleable columns (**Name**, **Folder**, **Status**, **Date**, **Duration**, **Size**, **Resolution**, **Codec**, **FPS**, **Bitrate**, **Type**, **Fav**, **Rating** and **Actions**), sorts by clicking column headers, remembers its sort and grouping separately from Grid view, and marks Keep, Delete and Skipped rows at a glance. In both Grid and List views, navigate with the arrow keys, `Home` and `End`, open Review with `Enter`, and mark focused or selected videos directly with your Keep, Delete, Skip, Reset, favorite and rating shortcuts.
- **Workspace switcher, collapsible sidebar rail and docked Folder Explorer**: switch between **Library**, **Duplicates** and **Clips** from the sidebar (with counts on each tab), collapse the sidebar into a compact icon rail with quick status filters and actions, and toggle a docked **Folder Explorer** pane whenever the session has subfolders or multiple roots to browse, search, filter and act on folders in a tree.
- **Folder-grouped delete staging modal**: deleting marked videos now opens **Delete marked videos**, listing every marked file grouped by folder with counts and sizes. Filter the list, include or uncheck whole folders or individual videos, unmark a video back to Pending in place, see offline videos flagged as skipped, and review busy-file retries or permanent-delete fallbacks in the same window.
- **Searchable Settings**: a search box in Settings filters settings and keyboard shortcuts across every tab and jumps straight to the matching tab.
- **Resolution filter and Unreviewed folder sort**: filter the Library by resolution (**4K+**, **1440p**, **1080p**, **720p**, **SD**) in the sidebar, and sort grouped folders by **Unreviewed** count (alongside name and size).
- **Action queue for long-running jobs**: starting **Find Duplicates**, **Find Partial Clips** or **Regenerate Thumbnails and Metadata** while another long job or folder check is running prompts to queue it behind active work (or run right away during folder checks; small regenerations of 10 or fewer videos run immediately). Queued actions appear in the title bar status popover with cancel and clear controls, show a queued state in the sidebar, and keep **When processing finishes** waiting until the queue drains.
- **Drag videos out to the file manager**: drag one or more selected videos from the Library (grid or list), or the current video from Review's thumbnail strip or player, straight into Explorer, Finder or your file manager to copy the files without disturbing your session.
- **Reveal button in Review**: a **Reveal** button in the Review action bar opens the current video in your file manager.
- **Folders open from the cache.** Opening, rescanning or adding a folder shows the videos VideoCull already knows at once, then checks the folders in the background and applies what changed: new videos are added, missing ones removed and changed ones replaced. You can browse, review and mark videos during the check, and the title bar says **Checking folders for changes**. A folder without a cache is scanned first, as before.
  - A video cannot be deleted until the check has reached it; the delete result says **not checked yet**.
  - The check waits while you play a video from the same drive, so playback on slow network and cloud drives is not held up.
  - A folder that cannot be reached during a rescan or the check keeps its videos, dimmed as offline, with a notice. They cannot be deleted while offline.
- **Mouse wheel and trackpad scrubbing** over the playing video in Review, also in fullscreen. A full turn of a mouse wheel is about one minute. Hold `Alt` (`Option` on macOS) to scrub 4x faster, or `Shift` for 0.1x fine scrubbing. Turn it off or set its sensitivity (0.25x to 4x) in Settings > Grid & review. Scrolling over the player controls, or with `Ctrl` or `Cmd` held, does not seek.
- **Loop button** in the Review player, between Play and Volume: **Off**, **This video only** (off again when you leave the video) or **All videos** (kept until you turn it off, also after a restart).

### Changed
- **Library top bar**: video sorting, folder grouping and folder sorting, and the **Card size** slider (or **Columns** picker in List view) moved from the sidebar into the Library header bar alongside search and the result count.
- **Window startup**: VideoCull now opens maximized by default while keeping its standard restore size.
- **Refined visual styling and upgraded Light theme**: higher-contrast light mode surfaces, cards, workspace tabs, folder headers and controls across every view, aligned lavender accent and text selection contrast, framed sidebar header actions, and unified header alignment and spacing across workspaces.
- **What's New window tour and previews**: the What's New dialog now steps through each highlight one at a time with large theme-aware screenshots and looping video previews, plus live controls for mouse wheel scrubbing, sensitivity, and Dark/Light theme.
- **Faster duplicate fingerprinting and cache reads**: checking near misses in a duplicate search computes picture fingerprints about 15 times faster, and the app stays responsive while it runs (stored fingerprints stay valid). Duplicate and audio fingerprint caches are now loaded read-only in batches with progress updates.

### Fixed
- **Duplicate and partial-clip path handling and error reporting**: duplicate detection and Find Partial Clips on Windows no longer drop or misclassify videos when file paths differ in letter case, and they report an error instead of silently returning empty results when pre-checks leave fewer than two comparable videos. Automatic duplicate detection after a scan also respects **Videos to search** and surfaces errors if a run fails.
- **Duplicate group pruning**: if a video is removed while a duplicate search is running, affected groups are rebuilt from the remaining matches instead of keeping broken entries.
- **Windows virtual drives**: videos on Windows virtual drives (such as `subst` drives) now resolve and open properly.
- **Paths starting with `..`**: folders and files whose names start with `..` are no longer blocked by path containment checks.
- With a whole drive loaded (such as `D:\`, or `/` on macOS and Linux), **Clear Cache** and the clean-up of missing folders skipped everything below it.
- The title bar status is centred while a folder is being scanned.

### Known issues
- **Duplicates results can stay blank**: if you open **Duplicates** before any results exist and then run **Find Duplicates**, the run can finish without showing the groups. The "Find duplicate videos" message is also drawn against the left edge of the workspace instead of centred. Both are fixed in the next release.

## [2.7.0] - 2026-12-03

Clearer partial clips, quicker selecting and playback, and deletes that explain themselves.

- **Partial clips are easier to judge.** Copies and excerpts of one video share a card on one timeline, with filters, sorting and an experimental suggested keeper.
- **Play from a thumbnail.** Open a video at the moment a frame shows, and see the footage while hovering the seek bar.
- **Drag to select.** Sweep across cards instead of clicking them one by one.
- **Failed deletes say why**, and files that were in use can be retried.
- **Choose when short videos get one thumbnail.**
- **See what changed** in a new What's New window after an update.

### Added
- **What's New window**: after an update it opens once with the main changes and lets you set drag selection, the short-video thumbnail cut-off and partial clip keeper suggestions in place. It does not open on a new install, and waits while the privacy screen is up or a scan is running. Reopen it from Help > What's New.
- **Suggested keeper for partial clips** (experimental): each card of Find Partial Clips suggests a video to keep, by your **Suggested keeper priority** among the longest video and its copies, and its label says **Suggested keeper** in green. **Select for deletion** on a card selects the videos whose footage all stays in that keeper: its other copies and the videos fully inside it, each only when the keeper has all of its footage, including its own start and end. Videos that only share a stretch or sound are never selected, nor are videos marked Keep (or Skipped, when protected). A clip with a better picture than the keeper is still selected, with **Better picture than the keeper** under its bar. **Mark as selected keeper** in a copy's right-click menu keeps that copy instead. **Suggest a keeper (experimental)** in Settings > Duplicates > Partial clips turns all of this off.
- Partial clips can be filtered by kind in the sidebar (**Same video**, **Fully inside**, **Shares**, **Same sound**; none chosen shows all) and sorted by shared length, similarity, videos in entry, space to free or total size. The sidebar counts the space the shown suggestions would free.
- **Intros and outros** in Settings > Duplicates > Partial clips (10 seconds by default): footage at the start or end of a video that the other lacks, up to this long, is not reported as missing and does not stop a video counting as fully inside. It changes labels only, not what is found or suggested for deletion.
- **Click a thumbnail to play from there.** Each new thumbnail remembers the moment it was taken at; `Ctrl`/`Cmd`+clicking a frame in the grid, or clicking a frame in Review, plays from that moment; a plain click still opens Review on the thumbnails. Thumbnails made before this open at an estimated moment (a few seconds off at most, or the start when it cannot be estimated) until you regenerate them. Hovering Review's seek bar shows the video itself at that moment.
- **Drag to select.** Settings > View > Selecting several videos lets you drag over cards to select them (starting on a selected card unselects instead), alongside (the default) or instead of Shift-click. Jumping to a card further along covers the cards in between, and Escape undoes the drag.
- **Single thumbnail for short videos** in Settings > Thumbnails: videos shorter than this (10 seconds by default; 0 gives every video the full set) get one thumbnail. Existing thumbnails keep their frames until you regenerate them.
- Each partial clip row shows resolution, frame rate and bitrate, marking the best of the card, and says in amber which parts of the video the others do not have.

### Changed
- Partial clips are shown as cards like duplicate groups: copies and excerpts of one video share a card, with every video placed on the longest video's timeline, and the header shows what the videos share, the match score, the number of videos and their total size. The list is shorter, ranked by how well the pictures match, and scrolls faster.
- Partial clip picture checks follow **Ignore black bars**, as duplicate matching does; before, black bars were always ignored there. Blank frames stay skipped in partial clips whatever **Skip blank frames** is set to, since cuts often land on fades.
- The switch at the top of the duplicate sidebar says **Duplicates** instead of Groups, and shows each count under its label.
- A failed delete now says why: a file that is in use, protected, already gone, changed since the scan or outside the session. Only a missing Recycle Bin or Trash offers the permanent delete, and a file in use offers Retry for just those files. Thumbnail and metadata work on files being deleted is stopped first, and Review is left so the player lets go of the file.
- Regenerating thumbnails keeps the old frames on screen until the new ones are saved, and an interrupted rebuild no longer leaves a video without thumbnails.
- Videos shorter than the single-thumbnail cut-off now get one thumbnail made, instead of a full set of which only one was shown.
- The Linux AppImage no longer needs FUSE 2 to be installed.
- Downloads are smaller: installers and packages contain only the app, without the extra project files and second copy of FFmpeg that 2.5.0 and 2.6.0 carried.

### Fixed
- Find Partial Clips no longer lists large numbers of weak matches for videos that only share repeated background music.
- In duplicate review, choosing another keeper with **Mark as selected keeper** after **Select for deletion** left the new keeper selected, so **Mark selected as Delete** could mark every copy. The group's selection now follows the new keeper. **Mark selected as Delete** also leaves a group's copies unmarked when its keeper was marked Delete after selecting, or is selected too, and says so.

## [2.6.0] - 2026-11-25

A big update for finding duplicates, with faster ways to review.

- **Find clips cut from longer videos.** The new, optional Find Partial Clips finds excerpts and compilations of other videos by comparing their sound and then their pictures.
- **Duplicates are matched more reliably.** Copies with black bars, a start shifted by a moment or damaged stretches are now found, and different scenes that only look alike, such as two dark shots, are no longer grouped. Groups come back when you reopen a session, and the list says why a copy is not the suggested keeper.
- **Duplicate searches are lighter.** Comparing with pHash is much faster in large libraries, and Visual similarity needs about half the memory.
- **Quicker culling in Review.** Keys for favorites and ratings, a skip length you can choose, a clear decision badge, Reset everything, and Undo and Redo for every edit.
- **Clear out short clips in one step.** Mark Short Videos for Deletion marks everything under a length you choose, with a preview and one Undo.
- **Duplicate settings are easier to follow.** They are grouped by what you decide, with clearer names.

### Added
- **Mark Short Videos for Deletion...** in the Actions menu, and a small button beside the sidebar's Duration filter, marks the videos in the current view that are shorter than a length you choose as Delete. The length starts at the Duration filter's maximum when one is set, otherwise at 10 seconds, with buttons for common lengths. The dialog previews how many videos and how much space that is, and can show them in the grid first. Videos marked Keep or Skipped, rated, favorited, bookmarked or already marked Delete are left alone, as are videos whose length is unknown, and one Undo reverses the batch.
- Review has keys for favorites and ratings: `V` toggles the favorite, and `=` and `-` raise and lower the rating by one star, stopping at 5 stars and clearing the rating when lowered from 1. They can be changed in Settings > Keyboard shortcuts, are listed in the shortcut help, and do nothing while the favorites or ratings feature is turned off.
- **Skip length** in Settings > Grid & review: how far the rewind and forward keys jump while a video plays in Review, 2, 5, 10, 15 or 30 seconds (5 by default). The player's own `J` and `L` keys use it too, where they jumped 10 seconds before, and the shortcut lists show the chosen length.
- Review shows the decision of the video as a labelled badge (Keep, Delete or Skipped) with an icon beside its details, so it no longer rests on the color behind the video alone.
- **Reset everything** in Review's right-click menu, the grid's batch bar and the grid card and folder menus sets videos to Pending and clears their bookmarks, plus the rating and favorite while those are shown, in one step you can undo.
- **Redo** with `Ctrl+Shift+Z` or `Ctrl+Y` repeats an edit you undid.
- **Find Partial Clips** finds videos that contain part of another video, such as an excerpt of a longer recording or a compilation of several clips. Turn it on with **Find partial clips** in Settings > Duplicates and start it from the sidebar; it never runs on its own. It reads the sound of every video once, which takes about as long as reading the files, and keeps it for later searches (about 115 KB per hour of sound). The search for shared sound runs on as many processor cores as **Parallel FFmpeg processes** allows. Picture checks are kept too, so a later search only checks stretches of new or changed files. Every stretch that sounds the same is checked with pictures: when they match, the list says for example **Contains 0:20 of concert.mp4, from 0:30 to 0:50 — sound and picture match** and shows the stretch on a time bar from the start to the end of the longer video; when only the sound matches, the pair is listed as sharing sound, with pairs whose pictures differ collapsed under a count. Videos that only share an intro, an outro or a short stretch of music are left out before any picture is read: a pair is checked when the shared sound covers at least 40% of the shorter video or lasts five minutes, and sound found in more than 25 videos, such as a channel jingle or a popular song, is not searched; the sidebar says in how many videos such sound was skipped. Both values are adjustable in Settings > Duplicates under Partial clips. Two videos with the same sound and pictures throughout that the duplicate run did not group are listed as **the same video**. Partial clips get no suggested keeper, since an excerpt is not interchangeable with its source; you can play and mark both videos, or mark the pair as **Not a match**. A clip found in several copies of the same video is listed once, with the other copies under **Also found in other copies**, and Not a match covers them all; its message offers **Undo**. Videos already in one duplicate group are not searched, and the list is kept with the session's duplicate results until a duplicate run with other matching settings replaces them. The other way round, partial clips found after such a settings change replace the duplicate groups found before it. While the list is open, the sidebar and the title bar menu offer only what applies to it: the sidebar filters it by path and sorts it by shared length, share of the shorter video or total size, the title bar steps through it with **Entry 3 of 12** and **Go to Entry...**, and **Show Duplicate Groups** returns to the groups. Right-clicking a video in the list offers the same play, reveal, mark and copy path actions as in duplicate groups, and a marked video says so beside its name.
- **Double-check near misses** in Settings > Duplicates, on by default: a pair that scores up to 20 points below your similarity value (10 with Visual similarity) is compared again with frames from one second before to one second after each sample. A copy that starts a moment earlier or later, or a re-encode whose frames fall slightly differently, is then matched when one consistent time shift brings it to your similarity value, and its group says **Starts a moment earlier or later**. The range can be set from 5 to 30 points or turned off. The extra frames are read for at most 200 videos per run and kept for later runs; when near misses are left over, the result says how many and **Check remaining near misses** checks them all. A run lists at most 50,000 near misses, the closest first; in a library with more, the sidebar counts the weaker ones apart, since no run reaches them, and a smaller near-miss range leaves them out.
- Duplicate groups come back when you reopen a session: after its scan, the groups of the last duplicate run return with your manually chosen keepers, and the sidebar shows when they were found, for example **From 14 Nov 2026 — 3 videos added since**. Videos that were deleted or changed since are taken out and their groups rebuilt from the matches that remain, pairs marked **Not a match** stay out, and a change to a setting that decides which videos match discards the stored groups. Nothing is restored when part of the session could not be scanned, so an unplugged drive never removes groups. The results of the ten most recent sessions are kept in VideoCull's data folder; they hold no file paths, and **Clear Cache** removes those of the loaded folders.
- Two suggested-keeper rules in Settings > Duplicates. **Readable everywhere**, first by default, passes over a copy that could not be read at a sampled moment another copy of the group could read. **Has sound**, last by default, prefers a copy with an audio track; a video whose details have not been read yet counts as having sound. Existing rule orders get Readable everywhere at the top and Has sound at the bottom; move them like any other rule.
- **Ignore black bars** in Settings > Duplicates, on by default: duplicate detection also matches copies that only differ by black bars above, below or beside the picture, such as a letterboxed copy of a full-frame video. Each video is compared both as it is and without its bars, and the better score counts, so the setting can add matches but never removes one. It works with both comparison methods.
- **Skip blank frames** in Settings > Duplicates (Advanced), on by default: sampled frames that are a single flat colour, such as a grey card or a fade, no longer count as evidence, so two videos that only share blank passages are no longer reported as duplicates.
- **Match partly unreadable videos** in Settings > Duplicates, on by default: a video whose file is damaged or cut off at some sampled positions is compared on the samples that could be read, so it can still be found as a copy of the intact file.
- **Outline check** in Settings > Duplicates for Visual similarity, on at **75% (recommended)** by default: a sampled frame also has to share the outlines of the other video's frame, so clips filmed in the same place a moment earlier or later are no longer reported as copies. Frames that match at 97% or more pass without it, and a copy that starts a moment later is checked after its timing is lined up, so known copies are still found. On a real library at the new Visual similarity value of 90%, it found all 10 hand-checked copies without grouping any of 6 different videos, which grouped 2 without it. The limit can be set from 70% to 90% or turned off; when it is off, the setting says what that means and offers **Use 75% (recommended)**.
- **Samples needed for a match** in Settings > Duplicates (Advanced): how many samples must be compared before two videos can match. **Automatic**, the default, keeps the previous rule (2, or 1 with one sample or first-sample scoring). A match decided by a single sample can only join a group of three or more when another member supports it.

### Changed
- **Reset** is now **Reset status**: it sets the status to Pending and leaves the rating, favorite and bookmarks as they are.
- Undo covers every review edit, including ratings, favorites and bookmarks, in one history, and the Actions menu names the edit Undo and Redo act on. In Review, Undo goes to the video it changed, so a decision on another video is never reversed out of sight.
- Notices have an icon and a countdown, pause while the pointer is over them, and offer an **Undo** button where an edit can be undone.
- The About panel shows the VideoCull icon instead of a text placeholder.
- The Duplicates settings are grouped by what you decide, each group saying what it covers and when its changes apply: **Searching**, **Matching**, **Copies that differ** (black bars, flipped, partly unreadable and shifted copies), **Partial clips**, and **Keeping and deleting**, which now also holds the ignored matches. **Advanced** is folded away and lists what is inside. Some settings have clearer names: **Videos to search** (was Default scope), **Samples per video** (was Samples) and **Length difference** (was Duration tolerance).
- The **Resolution** rule of the suggested keeper compares the picture inside black bars, not the frame around it. A letterboxed copy whose 640-line frame holds a 480-line picture is no longer suggested over the 480p original for its frame size; between copies with equally large pictures the next rule decides, and a copy that loses this way says **Not suggested: smaller picture inside black bars**. Pointing at the resolution of a copy with black bars in a duplicate group shows the picture inside them, for example **480p picture inside black bars (1138×480 of a 1138×640 frame)**, also when the bars leave the resolution label unchanged, and the resolution marked best in a group is the one the keeper rule prefers.
- Finding duplicates with **Visual similarity** needs about half the memory and is a little faster in large libraries: the sampled frames are kept once and shared with the comparison, instead of being copied for it and copied again mirrored. Measured with 50,000 videos at 3 samples: 262 MB extra instead of 546 MB.
- **Visual similarity** compares where light and dark lie in each sampled frame instead of how much the brightness differs. Two different dark or dim scenes no longer match just for being dark: on a real library of 15,000 videos, 42 such pairs had scored 95% or more and now score 0–66%. Dimmed, brightened or recoloured copies are found instead. On the test collections it finds 30 of 31 known copies instead of 27, with no unrelated videos grouped, and comparing is about a third faster. New installs start with one Similarity value of **90%** for both methods. Existing settings move to separate values once: pHash keeps its value and Visual similarity is set to 90%, since earlier Visual values measured brightness. The warning for low values now starts below 90% for Visual similarity. **Ignore black pixels** and **Ignore white pixels** are removed: they only affected Visual similarity, and with its new comparison they no longer helped (Ignore black pixels made it miss copies that start a moment later); black screens, fades and letterboxing are handled by **Skip blank frames** and **Ignore black bars**.
- Duplicate groups say how they matched: **Identical files**, or **Same content at 3 of 3 sampled moments** with the fewest samples any match in the group was compared on, plus notes such as **Black bars ignored**, **Mirrored**, **Partly unreadable** or **Lengths differ by 2.0 s**. A group that rests on a single sample or on two videos that barely move is labelled **Single-frame match — check before deleting** or **Little movement — check before deleting** and listed after the other groups.
- A duplicate group is rebuilt from the matches between its remaining members when you delete a member, exclude a video or mark a pair as **Not a match**. Two copies that were only linked through the removed video are no longer kept together, a group can split into the parts that still match, and its score is the weakest match that remains. Before, a deleted member was only taken off the list, and Not a match inside a larger group waited for the next run.
- In the list view of duplicate groups, every copy that is not the suggested keeper says why, for example **Not suggested: lower bitrate** or **Not suggested: has no audio track**, and the **Suggested keeper** label names the rule that decided when you point at it. The reasons are hidden once you choose a keeper yourself. The gallery view shows the **Suggested keeper** or **Selected keeper** label on the keeper's card too, and marks each card's best and worse size, duration, resolution and frame rate the way the list view does.
- The sidebar of the duplicate view is shorter: **Back to Grid** and the duplicate settings button share the top row, the groups, videos and space you could reclaim are shown as counts, a switch between **Groups** and **Partial clips** with their counts replaces the separate buttons once partial clips were searched, the filters sit flat under one heading, and the run buttons come last under **Search again**. Without a review button, the marked-for-deletion card sits beside the preferences button.
- The **Duration** rule of the suggested keeper ignores differences of up to 2 seconds or 1 percent of the longest copy, whichever is larger, so the next rule decides between copies that only end a few frames apart. Before, a re-encode that was a millisecond longer could be suggested over the original.
- Comparing videos with the pHash method is much faster in large libraries: comparing 6,000 videos of similar length took 45 seconds and now takes under 2. The matches found are the same.
- Turning **Compare flipped videos** on or off no longer makes the next duplicate run read every video again: the mirrored fingerprint is always stored.
- On macOS, automatic processing uses up to 4 jobs at once with 16 GB of memory or more and up to 2 with less, limited to half the processor cores.
- macOS permission prompts now explain why VideoCull asks for access to your Desktop, Documents, Downloads, external drives and network drives.

### Fixed
- Duplicate detection compares a video and a copy of it in another container, such as an MKV remux of an MP4, on the same frames. Before, the two could be sampled one frame apart, which lowered their score and at 9 samples could split a set of copies over several groups. Sample times now follow the video's frame rate, so duplicate fingerprints are recalculated and the first duplicate run after updating takes longer. A video whose frame rate or duration is read only later, after a failed first read, is fingerprinted again at its new sample times.
- A damaged or cut-off video no longer fails duplicate fingerprinting because one sample position cannot be read. A frame up to 0.75 seconds away is used instead; when there is none, the fingerprint is kept with that position marked unreadable, so the video is not read again on every run. With **Retry failed fingerprints** on, such a video is read again.
- A video, or a smaller group of videos, that matches at least half of a duplicate group is added to it even when it does not match the one video the group was built around. Before, such videos were left out or shown as a separate group.
- Duplicate detection with 4, 5, 7 or 9 samples per video reads all samples in one pass instead of one pass per sample, which roughly halves fingerprinting time at those settings.
- Scans no longer spend time making previews for videos that could not be read. Empty files fail straight away, a warning lists how many videos were affected, and **Regenerate Thumbnails and Metadata** tries again. A scan also tries a video that could not be read again after a day, instead of skipping it for good.
- Scans skip `.git` and `node_modules` folders, and `.app` bundles on macOS, and no longer list TypeScript source files as videos. Real `.ts` and `.mts` video files are still found.

## [2.5.0] - 2026-11-04

### Added
- **macOS and Linux builds (beta)**: disk images for Apple silicon and Intel Macs, and for 64-bit Linux a .deb package for Debian-based systems, an .rpm package for Fedora and other RPM-based systems, and an AppImage for any distribution. They come with the same FFmpeg build as Windows; the optional hardware acceleration (Settings > Processing) uses VideoToolbox on macOS and VAAPI or NVDEC on Linux; Linux needs glibc 2.31 or newer. On macOS the window buttons and menus follow the system, Cmd works wherever Ctrl does, and the app does not update itself until it is notarized. On Linux every package updates from GitHub Releases; the .deb and .rpm ask for your password to install an update. Sleep and shut down after processing work on both, and the per-drive cache keeps each external drive's cache on that drive and the system disk's cache in the home folder.
- **Reopen the last session at startup** in Settings > General opens the folders that were loaded when VideoCull closed, with the same **Include subfolders** choice. It is off by default, and a session ended with **Close Session** stays closed. A folder that cannot be reached, such as one on an unplugged drive or an offline share, is left out with a notice naming it and stays part of the saved session, so it opens again once it is back.
- **Remove from Session** in the File menu and in the sidebar's folder menu unloads one of several loaded folders: point at it and pick the folder. The other folders stay loaded as they are, without a rescan, and the grid keeps the videos in view where they are.
- **Follow symbolic links (Experimental)** in Settings > Library & cache, off by default, scans folders and videos that symbolic links (and, on Windows, directory junctions) point to, also outside the opened folder. Each video is listed once however many links reach it, and link loops are skipped. Deleting a video reached through a link sends the video itself to the Recycle Bin or Trash, **Remove empty source folders after delete** never removes a link or junction, and a link that points at nothing is counted with the files that could not be read.
- **Codec in the suggested keeper priority** (Settings > Duplicates): rank videos by codec, with an adjustable codec preference that sits, collapsed, under the Codec rule (AV1, H.265/HEVC, VP9, H.264, VP8, MPEG-4, MPEG-2 and WMV/VC-1 by default). Once the preference is opened, a note appears when Video bitrate or File size is ranked above Codec, with a button to move Codec above them. Existing priority lists get Codec added last, so current suggestions do not change; move it above Video bitrate and File size to prefer, for example, an HEVC copy over a larger H.264 one. Codecs not in the list tie, and the next rule decides.

### Changed
- Recent entries remember whole sessions: every loaded folder plus the **Include subfolders** choice. File > Open Recent, the title bar folder switcher, the sidebar recents and the start screen list them; a session with several folders shows as the first folder and how many more, with every folder in the tooltip. Opening one replaces the loaded folders with all of its folders. Adding a folder to the open session updates its entry instead of adding another. Recent folders from earlier versions are kept as one-folder sessions.
- Recent entries count only the folders that can be reached, and an entry on an unplugged drive or offline share stays in the list, marked unavailable, instead of being removed at startup.
- Settings, Help and Keyboard Shortcuts grow with the window instead of staying a fixed size, so they use more of a large or high-resolution screen. They never get smaller than before, and they share one look for the title bar and close button.
- Help is easier to read: larger text in a wider, centered column, and every section of a page is shown open instead of folded. When there is room, an **On this page** list beside the text shows where you are and jumps to a section; in a narrow window the **Jump to section** menu does the same. The page's buttons, such as **Open web docs**, sit under the page title.
- Settings are grouped by task: **General** (theme, window, startup, export), **Grid & review** (grid defaults, Review playback and the optional rating and favorites controls), **Library & cache** (scanning, cache storage and clean-up, and what happens after deleting), **Duplicates**, **Processing** (thumbnails, FFmpeg, and a Power section with **Keep the PC awake while processing** and where to choose what happens when processing finishes) and **Keyboard shortcuts** (formerly Keybindings, with Review mode shortcuts grouped into Navigation, Decisions, Playback and While playing). Settings are grouped in boxes, with related ones side by side in two columns on the Duplicates, Grid & review and Processing tabs, dropdowns and buttons keep a sensible size in a wide window, on/off settings are switches, explanations are shorter and left out where the name says enough, text is a little larger, and the footer says that changes take effect when you choose **Save Preferences**.
- The Keyboard Shortcuts window groups shortcuts in boxes by what they do, with the name on the left and the key on the right. It now also lists the player's own keys, such as **J** and **L**, the number keys, **Home** and **End**. Keys that cannot be changed are dimmed, and **Change shortcuts** opens the matching Settings tab.
- In Review, **Space** and the **Pause** button pause and resume on the current frame instead of returning to the thumbnails and restarting the video. **Enter**, **Esc** or **Thumbnails** next to the bookmark button goes back to the thumbnails.
- The color behind a video you already decided on in Review is stronger, so Keep, Delete and Skip are easier to tell apart.
- The VideoCull window can no longer be made narrower than 1080 pixels (it was 900), so grids and dialogs keep enough room.
- Dropdowns use a theme-aware arrow with more room on the right instead of the system arrow.

### Fixed
- The title bar's location starts at the loaded folder. The folders above it collapse into one **…** whose menu shows where the folder is on disk, instead of offering actions that do nothing outside the loaded folders.

### Security
- The check that keeps file access inside the loaded folders refuses a path whose real location cannot be read, instead of letting it through.

## [2.4.1] - 2026-10-20

### Changed
- The duplicate Samples setting can score pHash matches by the first sample only: the first sample where neither frame is dark decides, which finds more duplicates at the cost of more false positives.
- The duplicate Similarity setting keeps a separate value for pHash and for visual similarity, and the value for the method that runs is used automatically.
- The duplicate matching settings are reordered: Comparison Method comes first, followed by Similarity and Samples. How samples are scored (average, every sample, or first sample only) is now one choice under Samples instead of two checkboxes in Advanced.
- The duplicate Similarity setting accepts any value from 0% to 100% instead of 80% and up, for copies in another resolution or quality that score lower. A note warns that unrelated videos start to match below 80% with pHash and at 90% or lower with visual similarity.
- Duplicate matches are now scored by the average of their samples instead of the weakest one, so one differing frame no longer hides a real duplicate. This also applies to existing installs once; choosing **Weakest sample** under Samples brings back the stricter rule.

### Fixed
- The previous and next arrows in Review stay in the same place whether or not a video is playing.
- Saving settings or the folder index no longer fails now and then on Windows when another save of the same file, antivirus or the search indexer briefly holds the file.
- The delete button in the title bar, **Delete Marked Videos** and `Ctrl + Backspace` can no longer start a second delete while one is still running.

## [2.4.0] - 2026-10-16

### Added
- One title bar in the app's style replaces the Windows title bar and the separate menu bar. The menus sit on the left, Windows still draws the minimise, maximise and close buttons in the light or dark theme, and on Windows 11 22H2 and newer the bar takes a soft tint from the desktop background, as Windows 11's own apps do; **Tint the title bar with the desktop background** in Settings > Interface > Window turns it off.
- The middle of the title bar shows where you are: the path of the folder at the top of the grid, the video open in Review with its place such as `34 / 210`, or the duplicate group at the top such as `Group 3 of 40`, with previous and next buttons and a number you can type to go to a group. Each part has a menu with counts and actions for that spot, and a path too long for the bar is shortened to `…`, which opens the hidden folders.
- Selecting a folder in the title bar path filters the grid to that folder and everything below it, whatever the sort order or grouping. The filter shows as a chip in the path and in the sidebar filters, can be limited to the folder alone, and clears with its `×`. Each `›` in the path lists the folders one level down with how many videos each still has to review, and with several loaded folders a switcher at the start shows all of them or one and lists recent sessions to open. `Alt + Left` and `Alt + Right` step through earlier folder filters, and `Ctrl + L` focuses the path.
- `Ctrl + K` (or the search icon in the title bar) finds menu commands, folders and videos in one search. Start with `>` for commands only, `/` for folders or `@` for videos; `Ctrl + G` opens it on folders. A folder can be scrolled to or filtered to, a video selected in the grid or opened in Review, and the last row moves the text into the grid search.
- While VideoCull is processing, the title bar shows the step and how far it is, with a pause button and a progress line along its bottom edge; the taskbar button shows the progress too. Selecting the status opens a panel with every running job and about how long each has left, plus **Pause Processing** and **When Processing Finishes**. In a narrow window the status shrinks to its progress, then to a progress ring.
- In duplicate groups, **Run Again with Visual Similarity** or **with pHash** switches the comparison method to the one the shown groups were not found with, saves it and finds duplicates again; the notice that follows can undo the switch.
- While videos are marked for deletion, the title bar shows how many and their total size; selecting it starts the usual delete flow with its confirmation.
- New menu commands: **Add Folder to Session**, **Open Recent**, **Close Session** and **Reveal Folder in Explorer** (File); **Find Duplicates** and **Pause Processing** (Actions); **Sort By**, **Group by Folder**, **Clear All Filters** and **Mute In-App Playback** (View); **Copy Path** and **Regenerate Thumbnails and Metadata** (Video); **Keyboard Shortcuts**, **Release Notes**, **Report a Problem**, **Open Log Folder**, **Online Help** and **Support VideoCull** (Help).
- The PC no longer goes to sleep on its own while VideoCull scans, reads video info, makes thumbnails or finds duplicates; **Keep the PC awake while processing** in Settings turns this off. **Actions > When Processing Finishes** can instead put the PC to sleep or shut it down once a run is done, after a 60-second countdown you can cancel. The choice applies to that run only. A pending update is held back when VideoCull shuts the PC down.
- Bookmarks show as marks on the Review playback timeline.
- Settings > About shows the license and a list of third-party notices for the bundled components.

### Changed
- Regenerating thumbnails for videos or a folder now also reads their file information (duration, codecs, bitrate, resolution, frame rate) again, and the commands are named **Regenerate Thumbnails and Metadata**.
- VideoCull now bundles FFmpeg 9.0.2, built from published source and licensed under the GNU GPL version 3 or later. Duplicate fingerprints made with the previous FFmpeg are recalculated, so the first duplicate run after updating takes longer.
- VideoCull requires Windows 10 version 22H2 (build 19045) or Windows 11.
- The Review player uses the app's glass surfaces with rounder controls and calmer control fades, and the gradient behind persistent controls is limited to the control bar. Text and controls grow less in fullscreen and wide players.
- Menu commands that cannot do anything right now are greyed out instead of silently doing nothing. Behind the privacy screen only **Privacy Screen**, **Full Screen** and **Exit** work.
- **Reveal in Explorer** and **Play Externally** also act on the single selected video in the grid, and **Copy Path** and **Regenerate Thumbnails and Metadata** on every selected video. **Delete Marked Videos** shows how many are marked.
- Menu names follow common Windows wording: **Open Folder**, **Larger Cards** and **Smaller Cards**; **Settings** sits next to **Exit**.
- Right-click menus throughout the app now work from the keyboard: the arrow keys move through the items, a letter jumps to the next item starting with it, and `Esc` closes the menu.
- The folder filter from a grid folder header and the one from the title bar are now one filter, and **Review This Folder** brings back the earlier folder filter when Review closes. Review names the filtered folder instead of "filtered selection".
- Pausing processing moved from the sidebar to the title bar.
- The sidebar's folder card is now one button with the folder's name, which opens **Open Another Folder**, **Add Folder to Session**, **Rescan** and **Close Session**; the full path is in the title bar. Recent folders open from a small button beside **Include subfolders**, and their right-click menu can also remove a folder from the list.
- Duplicate gallery cards are narrower and sized to show 16:9 thumbnails without black bars; rows of portrait videos grow to show their thumbnails in full.
- Filtering, sorting and the folder lists are faster in large sessions.
- The sidebar remembers which sections are collapsed, shows how much of the library is reviewed above the status tiles, keeps **Delete** and **Review** pinned to the bottom with a summary of the marked videos, and shows the folder and video sort controls side by side. The rating filter is one line under Duration, the folder filter is spaced like the other filter buttons, and the extra filter buttons no longer cut off their labels.
- The file size and duration sliders now line up with their thumbs, give smaller values more room on the track, and snap to the values shown in their labels.

### Fixed
- Time a video spends paused no longer counts against its thumbnail time limit.
- Videos on slow drives get more time for their video info and are retried when it still times out.
- Creation dates from before 1970 are kept, and a 1970 date reported for a video that has none is ignored.
- Review keyboard shortcuts keep working without the player focused, and modal backdrops stay above the title bar.
- Deleting marked videos is disabled while a scan runs.
- The grid's scrollbar no longer runs behind the top toolbar, and scrollbars are easier to see in the dark theme.
- The thumbnail notice says thumbnails were created, not rebuilt, when videos had none before.
- Scrolling up through duplicate groups no longer jumps back to where it was.
- Portrait videos in the duplicate gallery no longer run into the next group.
- The file size slider can be moved with the arrow keys past every size it snaps to, instead of springing back to the same spot.
- Review decisions that are still being saved are finished before another folder opens or VideoCull quits, which waits up to 2 seconds for them and warns if any could not be saved. A failed save that is retried later can no longer overwrite a newer decision.
- Settings and cache files are written through a temporary file that then replaces the old one, so an interrupted write no longer damages them.
- A scan no longer deletes the saved decisions and thumbnails of videos in a folder where a file could not be read. Cleanup skips such folders and the scan reports the skipped files.
- Updating thumbnails or video information no longer undoes a video's status, rating, favourite or bookmarks. They are only reset when the file's size or date changed.
- Thumbnails made from an earlier version of a video are no longer reused after the video is replaced.
- Duplicate detection stops when folders are closed, the cache is cleared or the cache location is moved. Reading the frames of one video is limited to 120 seconds, and a video that times out is tried again on the next run instead of being remembered as failed.

### Security
- The VideoCull window can no longer navigate away from the app's own page, open new windows or embed web content, and the app's internal channels only answer the app's own window.

### Removed
- The interface reload (`Ctrl + R`) is no longer in the released app, and **Clear Cache and Reload** no longer has a shortcut; it sits at the bottom of the File menu.

## [2.3.2] - 2026-09-30

### Fixed
- Rescanning a library no longer fails when a subfolder still has cache data but no longer contains any videos, for example after all of its videos were deleted or moved.

## [2.3.1] - 2026-09-29

### Changed
- Reworked cache database handling to remove the slowdowns introduced in 2.3.0 on libraries spread across many folders. VideoCull 2.3.0 closed each folder's cache database as soon as it was no longer in use, so scans, metadata and review saves, duplicate runs, and deletions kept reopening the same databases.
  - Recently used cache databases now stay open within limits based on the computer's installed memory. Up to 128 idle databases stay open on systems with 8 GB of RAM or less, 256 with up to 16 GB, and 512 with more.
  - After five minutes without cache activity, idle databases above that number are closed gradually. Hard caps of 256, 512, or 1,024 idle and 512, 1,024, or 2,048 total open databases close the least recently used idle databases first when a library needs more.
  - Cache database work now runs on a background worker instead of VideoCull's main process. Queued cache work is finished before the app closes.
  - Scans now load and update each folder's cache in a single pass instead of reopening its database in every scan phase. Metadata and thumbnail results are saved in batches, and review decisions update only the fields that changed.
  - Duplicate detection keeps fingerprint data in memory for the rest of the session and reuses it on later runs. Visual comparison samples kept this way are limited to 64, 128, or 256 MB, depending on installed memory.
  - Generated thumbnails of deleted videos are now removed directly instead of being sent to the Recycle Bin.
  - Existing caches are used as they are; no migration is needed.
- Duplicate detection now uses pHash by default because it produces far fewer false positives. Existing settings switch to pHash once; visual similarity remains available in Settings.
- Each duplicate group now shows its weakest match instead of the average, which is the same value the Similarity setting tests; the average is shown on hover. With **Require every sample to meet similarity** on, a match is scored by its weakest sample. The minimum-similarity filter hides groups whose weakest match is below the chosen value.

### Fixed
- Deleting now refuses files that were replaced or modified since the last scan. Rescanning resets review state and cached details for replaced files, and duplicate detection no longer reuses fingerprints from changed files.
- Changing the cache location no longer switches to the new location after a partly failed move. The previous caches stay in place and in use until every cache has moved.
- Clearing the cache now reports a failure when a cache database cannot be deleted, for example because it is locked, instead of reporting success.
- When several folders are loaded, a failed review save in one folder no longer discards pending retries for the other folders.

## [2.3.0] - 2026-09-20

### Added
- Added a Microsoft Store edition with Store-managed installation and updates alongside the direct-download edition, including safeguards that prevent both editions from using the shared profile simultaneously.
- Added transition notices that identify older, matching, newer, or unknown direct-install versions and can open the verified direct-edition uninstaller without removing shared profile data.
- Added cache-location details in Settings, including availability and ownership information plus controls to open or copy active cache paths.
- Added a sidebar control to pause and resume metadata, thumbnail, and duplicate processing without losing completed progress.
- Added a per-group **Select for deletion** action in duplicate review. It follows the group’s current selected keeper, stacks selections across groups, and preserves unrelated selections when a group is dismissed.

### Changed
- The Microsoft Store and direct-download editions now share the `%APPDATA%\VideoCull` profile, including settings, review decisions, databases, and the default thumbnail cache.
- Store session, log, crash, and other disposable runtime data remains isolated inside the Windows package while persistent user data stays available to both editions. Incompatible profile formats are rejected before shared data is changed.
- Microsoft Store builds now direct users to Microsoft Store for updates instead of using the GitHub updater.
- Adding folders to an existing session now scans and merges only the newly added folders instead of repeatedly rebuilding the entire session.
- Reduced UI stalls and memory growth in large sessions, especially when adding folders, changing duplicate keepers, and moving between duplicate and playback review.
- Reduced cache connection, memory, and disk-activity spikes during scans, rapid review decisions, and background media processing.
- Files that cannot be moved to the Recycle Bin are now listed for review before VideoCull offers permanent deletion.
- Renderer crashes now produce local diagnostic dumps without uploading them, and the app log identifies the dump location.

### Fixed
- Returning from duplicate playback now preserves the duplicate list’s scroll position.
- Duplicate size comparison now marks the larger file as best independently of the other quality metrics.
- Parent and child folders added to the same session no longer produce duplicate video entries.
- Cached thumbnails are reused only when the complete expected filename set exists and every image is non-empty.
- Failed metadata probes are recorded and temporarily backed off instead of being treated as successful incomplete results and retried repeatedly.
- Web documentation links now open correctly from the in-app documentation window.
- Deeply nested or long folder paths no longer create cache database paths that exceed Windows SQLite path limits.

## [2.2.1] - 2026-09-09

### Changed
- Standardized the current product, executable, installer, shortcut, publisher, repository, and documentation identity as VideoCull by StippieDot.
- Renamed the Windows installer to `VideoCull.Setup.2.2.1.exe` and the installed executable to `VideoCull.exe` while preserving the existing application ID and upgrade location.
- Moved the production Electron profile from `%APPDATA%\video-cull` to `%APPDATA%\VideoCull` with an atomic directory rename. If Windows cannot rename it, VideoCull keeps using the original profile and tries again on the next launch.
- Added directory-level safety checks and safe handling when both old and new profile folders exist. VideoCull never merges, copies, overwrites, or deletes those profiles automatically.

## [2.2.0] - 2026-08-28

### Added
- Added a persistent light theme with app-wide styling, a visible theme control, a configurable keyboard shortcut, and startup persistence.
- Added an option to keep the playback timeline and controls visible while reviewing videos.
- Added a sessions-and-folders guide and expanded the in-app and website documentation for grid, review, duplicate, cache, settings, and safety workflows.

### Changed
- Replaced the Video Cull logo and application icon throughout the app, Windows executable, installer, uninstaller, and generated shortcuts.
- Reorganized Interface settings into clearer sections for grid defaults, Review mode, and report export.
- Changed downloaded updates to require an explicit choice between updating now, installing on exit, or being asked later.
- Updated Electron and related runtime packages.

### Fixed
- Review shortcuts continue working after interacting with the embedded video player.
- Playback controls remain accessible during keyboard-driven review sessions.
- Grid scrolling stays anchored when batch status changes remove videos from the current filter.
- Search shortcuts no longer interfere with editable fields, and cached thumbnails appear more reliably.
- MPEG-4 Part 2 videos now open in the external player instead of showing a black frame in the built-in player.

## [2.1.0] - 2026-08-22

### Added
- Added an offline, searchable in-app documentation modal opened from the Help menu, app chrome, or `F1`.
- Added a Mintlify documentation site covering the main grid, review, duplicate, cache, processing, settings, formats, troubleshooting, FAQ, installation, and development workflows.
- Added dedicated guides for delete safety and cache/processing decisions.
- Added live in-app shortcut tables that reflect the user's configured keybindings while the website continues to show defaults.

### Changed
- Made the selected Mintlify MDX pages the shared source for both web and in-app documentation, with an explicit in-app allowlist for user-facing pages.
- Redesigned the documentation modal around compact grouped navigation, collapsible sections, responsive fixed-height sizing, a smaller search field, and direct links to relevant settings.
- Expanded and consolidated the user guides to remove repeated sections and make guidance more task-first.
- Improved duplicate matching so exact matching respects duration and keeper selection prefers bitrate within the same resolution tier.

### Fixed
- Natural filename sorting now orders numbered files as people expect, such as `file 2` before `file 10`.
- Review shortcuts continue working after interacting with the video player using the mouse.
- Closing duplicate video playback no longer intermittently resets the list to the top.
- Previously decided videos again show their Keep, Delete, or Skip color when reopened in review mode.

## [2.0.0] - 2026-06-24

Video Cull 2.0.0 has smarter duplicate review, richer media decisions, safer cache handling, clearer destructive actions, better mounted-drive behavior, and a UI that holds up better on very large libraries and high-resolution screens.

### Added
- Duplicate review mode for finding likely duplicates across all loaded videos or the current filtered view, with pHash and visual-similarity matching, adjustable thresholds, sample counts, sampling windows, flipped comparison, and optional run-after-scan.
- Suggested keepers for duplicate groups using resolution, bitrate, duration, FPS, and size, plus manual keeper overrides, protected Keep/Skip videos, ignored match pairs, group dismissal, and right-click duplicate actions.
- Richer review decisions with ratings, favorites, bookmarks, playback speed, global mute, next-undecided navigation, scoped review summaries, pending/delete totals, and undo-aware review flows.
- Media insight throughout the app: codec, container, resolution, FPS, metadata date, compatibility badges, metadata-based sort options, and clearer labels for resolution/FPS.
- Built-in playback fallback behavior for unsupported files, including compatibility checks, external-player handoff, and decode-error overlays when Chromium cannot play the stream.
- Grid search by filename or path, with `Ctrl+F` as the default shortcut and full keybinding customization.
- Context menus for grid videos, folder headers, duplicate rows, and duplicate groups, including reveal/copy-path, status changes, thumbnail regeneration, keeper selection, exclusion, and dismissal.
- Maintenance controls for stale-cache cleanup, missing-subfolder cache pruning, empty-folder cleanup after delete, and thumbnail-count rebuild warnings.
- Safer cache storage management across centralised, per-drive, and distributed cache modes, including cache-location validation and explicit migrate/start-fresh choices.
- Custom Windows installer artwork and shortcut choices while keeping current-user installation and install-location selection.
- App diagnostics and performance instrumentation for scan, render, duplicate, cache, and idle-state troubleshooting.

### Changed
- Upgraded Electron and refreshed the runtime/development dependency stack.
- Reworked the sidebar around large-library culling, with denser status/filter controls, clearer folder/session feedback, duplicate-mode controls, and better skipped/inaccessible folder reporting.
- Reworked the grid for large sessions with faster filtering/sorting, folder grouping, aggregate computation, virtualized rendering, stable search controls, and lower render churn during metadata and thumbnail updates.
- Reworked review mode so thumbnail preview and playback fit normal, maximized, and high-resolution displays while keeping the action controls stable.
- Improved scanner traversal throughput, stat batching, progress reporting, cancellation behavior, stale/superseded scan handling, and behavior on slow mounted drives.
- Improved metadata and thumbnail processing with clearer progress phases, better cancellation, short-video handling, safer reuse of existing thumbnail sets, and smaller renderer update batches.
- Improved duplicate detection performance with worker-based fingerprinting, batched database access, lower memory use, stronger candidate grouping, and more stable group IDs.
- Improved cache loading, saving, migration, recovery, pruning, and corruption quarantine behavior for existing libraries, including lower thumbnail-cache write churn and conservative concurrent folder-cache loading for very large libraries.
- Made potentially destructive or expensive maintenance behavior opt-in instead of surprising: stale-cache cleanup defaults off, empty-folder cleanup defaults off, and thumbnail-count changes warn before causing rebuild work.
- Updated development and CI workflows around Node 24, Vitest, Playwright, IPC contract checks, installer checks, native cache checks, and release packaging.

### Fixed
- Existing cache decisions, metadata, thumbnails, bookmarks, ratings, favorites, duplicate fingerprints, recent folders, and settings now survive rescans, relaunches, and upgrades more reliably.
- Destructive delete flows now validate loaded paths more strictly, clean related cache artifacts, report permanent-delete fallbacks clearly, and only clean truly empty folders when the user enables that option.
- Cache migration and cache-mode changes now avoid partial/clobber-prone moves and communicate migrate/start-fresh outcomes more clearly.
- Missing/offline folders and transient stat failures no longer silently prune cache by default.
- Open/reveal/play external operations and custom `thumb://` / `video://` serving now validate loaded paths more carefully.
- Built-in playback compatibility now better matches real browser support while FFmpeg-supported files can still be scanned for thumbnails and metadata.
- Thumbnail cancellation, short-video thumbnail reuse, failed thumbnail regeneration, and thumbnail-count changes behave more predictably.
- Duplicate reruns, deleted duplicate videos, stale duplicate selections, visual fingerprint settings changes, and hidden duplicate review state now clean up more reliably.
- Sort state, resolution labels, feature toggles, keybinding capture, focused input behavior, shortcut conflicts, and privacy/shortcut precedence are more predictable.
- New-folder and pending-scan UI states are clearer, reducing ambiguity when old videos are still visible while a new scan is starting.

### Tooling
- Added `npm run check:ipc`, `npm run check:installer`, `npm run test:renderer`, `npm run test:duplicates`, `npm run test:cache-native`, and expanded `npm run test:ci`.
- Added Playwright Electron regression flows for smoke, delete safety, relaunch persistence, and duplicate reruns.
- Added cache-clutter cleanup tooling, installer validation, release/test GitHub Actions updates, and broader regression coverage for Electron, renderer, cache, scanner, duplicate, processor, and settings flows.

## [2.0.0-beta.2] - 2026-06-11

This beta focuses on scaling duplicate review, reducing large-library slowdown, tightening media compatibility behavior, and raising the regression-testing baseline before the persistent-library work begins.

### Added
- Expanded duplicate-review tooling with richer group handling, better keeper controls, safer rerun flows, and stronger duplicate-session management.
- Context-menu actions and idle/performance diagnostics for faster inspection and debugging during heavy review sessions.
- Broader automated coverage across Electron, renderer integration, duplicate workflows, relaunch persistence, and delete-safety flows.
- Dedicated CI test workflow and Playwright/Vitest infrastructure for repeatable regression checking.

### Changed
- Improved app responsiveness across the renderer, sidebar, grid, review mode, scanner traversal, cache startup, and duplicate startup paths for larger libraries.
- Reduced duplicate-detection overhead with more selective fingerprint loading, cleaner worker flow, and lower main-process startup cost before comparisons begin.
- Improved cache and metadata persistence behavior with stronger save paths, better migration coverage, and more predictable reload/relaunch behavior.
- Refined compatibility handling so built-in playback rules better match real browser support, while additional FFmpeg-supported formats are recognized during scanning.
- Updated development and CI plumbing, including Electron/Vite dev-port coordination and refreshed GitHub Actions usage.

### Fixed
- Duplicate cleanup and delete flows are safer and more consistent, including reruns, fallback behavior, and follow-up state cleanup after removals.
- Sort state now persists more reliably, and resolution labels are normalized more consistently across the UI.
- Feature-setting toggles and related input behavior now behave more predictably.
- Cache, duplicate, and scan edge cases now fail more safely under heavy or unusual workloads instead of leaving stale state behind.

### Tooling
- Migrated and expanded the automated test stack around Vitest, renderer integration tests, and E2E release checks.
- Added more helper utilities, diagnostics hooks, and performance instrumentation to support future release hardening.

## [2.0.0-beta.1] - 2026-05-12

This beta is a major step toward Video Cull v2.0: richer review decisions, smarter library filtering, clearer media insight, safer cleanup, and more predictable playback for large video collections.

### Added
- Smarter review workflow with ratings, favorites, review summaries, delete totals, scoped review context, and next-undecided navigation.
- Richer library browsing with Library status filters, rating/favorite/incompatible filters, file-size and duration ranges, and cleaner active-filter controls.
- Deeper media insight with codec, container, resolution, FPS, compatibility badges, and new metadata-based sort options.
- More predictable playback with Video Cull's own compatibility policy, external-player fallback for unsupported media, decode-error overlays, and global mute.
- Better user feedback with in-app notifications for cache recovery, save delays, update state, and background maintenance.
- Feature toggles for enabling or hiding the new review, metadata, compatibility, and playback helpers.
- Thumbnail regeneration controls for stale, partial, or interrupted thumbnail sets.
- About/settings links for project, release, and support pages.

### Changed
- Upgraded Electron to 41 and refreshed application dependencies.
- Reworked the custom video protocol for Electron 41 compatibility and stricter file-serving rules.
- Reworked the sidebar around faster decision-making, with Library status filters promoted to the top and secondary filters kept more compact.
- Improved large-library navigation with updated grid virtualization, better scroll restoration, and folder headers that show filtered size next to total size.
- Made review and grid playback behave more consistently across compatibility, mute, metadata, ratings, favorites, and external-player actions.
- Improved thumbnail generation with clearer progress phases, ordered results, retries around difficult timestamps, and safer reuse of existing thumbnail sets.
- Cache loading and merging were hardened across central, per-drive, and distributed cache layouts.
- Improved export reports for multi-directory sessions.
- Made settings, cache migration, and update flows communicate their state more clearly.

### Fixed
- Unsupported audio/video decode failures now show an in-app explanation instead of failing silently.
- Corrupt cache databases are quarantined and rebuilt instead of blocking the app from loading.
- Deleted videos now remove related cache database rows, metadata entries, and thumbnail folders.
- Empty parent folders left after deletion are removed when safe; cloud drives without Recycle Bin support now fall back to permanent removal only for verified-empty folders.
- Partial or interrupted thumbnail folders are regenerated instead of being reused as if complete.
- Stale cache rows are refreshed when rescans find newer metadata.
- Save-cache failures now retry and warn the user when decisions may not yet be persisted.
- Global shortcuts now avoid interfering with focused controls, settings, and shortcut overlays.
- Update status handling now reports errors and ready states more reliably.

### Tooling
- Added an IPC contract checker for exposed Electron APIs.
- Added a cache-clutter cleanup script for old thumbnail/cache artifacts from earlier builds.

## [1.8.2] - 2026-05-01

### Changed
- Thumbnail generation now limits actual active FFmpeg processes directly: frames are extracted sequentially within each video while overall parallelism is spread across videos.
- Auto concurrency now accounts for the current thread-limit setting and allows higher single-thread process counts on capable systems while still capping by available memory.
- Hardware-accelerated thumbnail generation now pauses briefly between large batches to reduce GPU/driver pressure during long scans.
- Processing settings now use clearer wording around parallel FFmpeg processes and one-thread-per-process behavior, with expanded manual process limits up to 32.
- Removed the Minimal/Extended mode selector, first-run mode notice, View menu toggle, and mode shortcut because Video Cull no longer uses app-wide modes.

### Fixed
- Auto concurrency in Settings now recalculates from the unsaved local settings, so toggling thread limiting immediately updates the displayed process count.
- Cancelling thumbnail generation now also applies to fallback frame extraction.
- `ElectronAPI` TypeScript declarations now include the distributed cache confirmation API.

## [1.8.1] - 2026-04-27

### Fixed
- Playing videos after scanning a whole drive now works correctly. Drive-root selections such as `D:\` are now handled by the loaded-folder security check instead of rejecting every child path.
- Closing the app during large thumbnail-generation runs no longer triggers a main-process "Object has been destroyed" error from delayed progress batch sends.
- Video fullscreen now hides the Electron menu bar and restores it when fullscreen exits.

## [1.8.0] - 2026-04-26

### Added
- Auto concurrency now factors in available RAM — each ffmpeg instance uses ~400 MB, so the limit is capped to whichever is lower: half the CPU cores or `(free RAM − 1 GB) / 400 MB`. Prevents out-of-memory on lower-spec machines.
- Settings panel now shows the resolved thread count when Auto concurrency is selected, making the setting self-documenting.

### Changed
- Cache writes now fan out to per-folder SQLite databases that mirror the actual directory hierarchy on disk. Existing flat-root cache DBs are automatically split on first scan.
- Thumbnail output directory is resolved per-video when using folder-distributed cache, keeping thumbs co-located with their DB.
- Sidebar layout reorganized with improved visual hierarchy and spacing.
- `defaultGroupByFolder` now correctly defaults to `true` for existing installs that predate the setting.

### Fixed
- Grid thumbnail flicker eliminated: `filteredVideos` selector upgraded to shallow equality, preventing react-window from remounting all visible rows on every thumbnail batch update.
- `getItemSize` now uses a stable ref instead of reading rows state, removing a secondary source of row remounts.
- Thumbnails now fade in with a CSS opacity transition instead of snapping in abruptly.
- `ElectronAPI` TypeScript interface updated with missing `getAutoConcurrency` declaration.

## [1.7.0] - 2026-04-25

### Added
- Multi-directory sessions with true Add to Session behavior for dropped or selected folders.
- Cache storage modes for centralised, per-drive, and distributed cache layouts.
- Cache migration flow when switching storage modes, with migrate, start fresh, and cancel choices.
- First-run Minimal/Extended mode notice, Settings mode selector, View menu toggle, and configurable mode shortcut.
- Per-drive and central cache location validation with write tests before settings are saved.

### Changed
- Thumbnail files now resolve through cache-mode-aware roots instead of assuming one central cache folder.
- Grid folder labels include the root folder prefix when multiple roots are loaded.
- SQLite cache handles are kept per DB path so multi-directory operations do not close each other's connections.
- Cache writes now preserve future metadata columns when values are present.

### Fixed
- Batch cache saves fall back to chunked persistence for very large selections to avoid blocking the main process.
- Distributed cache index entries are pruned on startup when folders are no longer available.
- Scanner ignores distributed `.videocull` cache folders during recursive scans.
- Per-drive cache overrides must stay on the drive they configure.

## [1.6.0] - 2026-04-16

### Added
- Minimum duration filter in the sidebar, including a live mm:ss helper.
- Batch selection mode in grid view with checkbox controls and actions for Keep, Delete, Skip, Reset, and Clear.
- Folder header Review action to jump into review mode scoped to one folder.
- Export Report flow in Settings and app menu, including scope selection for all or filtered videos.
- Review mode reset shortcut with configurable keybind support.

### Changed
- Review counter pill now doubles as a progress indicator and shows decided versus remaining counts.
- Report export HTML now includes folder/subfolder grouping and separate Keep, Delete, Pending, and Skipped sections.
- Batch-delete fallback messaging now clearly reports permanent-delete outcomes when recycle-bin trashing is unavailable.

### Fixed
- Grid batch selection state now persists when leaving grid view and returning from review mode.
- Settings tab routing now re-targets correctly from menu actions, including repeated requests to open Reports.
- Export availability is disabled while scanning to avoid stale-data report generation.
- Report export cancellation now shows a cancellation message instead of a generic failure.

## [1.5.1] - 2026-04-13

### Fixed
- Grid mode now invalidates its virtualization cache immediately after folder or subfolder reordering, preventing large spacing gaps and overlap until the window is resized.
- Closing review mode now returns to the previous grid scroll position instead of resetting to the top.
- Autoplay from grid play-click is now one-shot: only the initially clicked video auto-plays, while next/previous navigation opens in thumbnail view.

## [1.5.0] - 2026-04-13

### Added
- Drag-and-drop folder opening for the full app window, with directory validation and clear error feedback for invalid drops.
- Folder choice flow when another directory is already open: "Open as new" or "Add to current session".
- Privacy screen toggle on `Shift+Esc` with a full-window overlay image (`src/assets/privacy-screen-dashboard-cover.png`).
- Recent directories with persisted timestamps, shown in both sidebar and empty state.
- Toast notification system for info and error feedback, with auto-dismiss and manual close.
- Keyboard-accessible folder choice modal with focus trapping and Escape-to-close.

### Changed
- Empty state recent-folders UI simplified to a minimal text-first layout.
- Recent folders shown in UI are limited to the 5 most recent entries.
- "Include subfolders" control moved directly under "Open Directory" for a cleaner flow.
- "Clear all" in recent folders is styled as a clearer interactive control.
- Relative-time and recent-path formatting utilities were centralized in `src/utils.ts` and reused across components.

### Fixed
- Renderer-to-main bridge now exposes dropped-path validation (`validateDroppedPath`) through preload.
- Privacy mode now blocks non-toggle keyboard input and prevents conflicting actions while active.
- Review-mode Escape handling no longer conflicts with `Shift+Esc` privacy toggle.
- Stale recent-directory entries are removed when invalid and are also pruned on app startup.
- Fixed regex path-splitting escape issue in sidebar recent-path formatting.

### Documentation
- Updated `README.md` with current quick-win features and privacy-screen shortcut.

### In Progress
- "Add to current session" currently shows a placeholder notification and is not fully implemented yet.

---

## [1.4.0] - 2026-04-10

Final stable release for the SQLite migration track.
This section is cumulative and includes all changes between `v1.3.0` and `v1.4.0`
(including `v1.4.0-alpha.1` and `v1.4.0-alpha.2`).

### Added
- **SQLite cache layer** — migrated from JSON to `better-sqlite3` with per-folder database files and a dedicated cache module.
- **Chunked bulk persistence** — added chunked SQLite writes with event-loop yielding to keep IPC/UI responsive during large saves.
- **Automatic JSON migration** — legacy `.video-cull-cache.json` is imported on first scan, preserving status and bookmarks.

### Changed
- **Cache architecture** — all cache IO now goes through a single DB path resolver and centralized DB lifecycle.
- **Thumbnail storage location** — thumbnails now live under the app cache root (`userData/video-cache`) instead of colliding with Electron internals.
- **Thumbnail path handling** — DB stores relative thumbnail paths, renderer receives absolute paths via boundary conversion.
- **Scan merge behavior** — cache merge now preserves cached duration, metadata date, bookmarks, status, and thumbnail references.

### Fixed
- **Cache wipe on restart** — resolved DB/thumb data loss caused by writing into Electron's internal cache area.
- **Cascade thumbnail loss on upsert** — replaced destructive replace behavior with safe `ON CONFLICT DO UPDATE` upserts.
- **Missed thumbnail migration path** — migration now checks filesystem state directly and supports cross-device move fallback.
- **Chunked path bypass bug** — ensured bulk initial scan saves use the chunked cache path (`saveCacheChunked`) instead of the blocking monolithic path.
- **Write amplification during thumbnail generation** — store now saves only changed videos (not whole arrays) for thumbnail/status/bookmark/undo updates.
- **Transient save failures** — added a retry queue for partial saves with race-safe token reconciliation.
- **Duration persistence on rescan** — cached duration now survives rescans when thumbnails already exist.
- **Delete flow overhead** — removed redundant full-cache save after batch delete.
- **Cache load performance** — removed N+1 thumbnail query pattern by bulk-loading and grouping thumbnail rows in memory.

### Docs
- **README maintenance** — marked screenshots section as outdated for the v1.3.0 baseline prior to migration work.

### Migration
- **Automatic transition** — old JSON cache files are imported and removed; durations/thumbnails are regenerated or merged from current cache/scan state as applicable.

## [1.4.0-alpha.2] - 2026-04-10

### Fixed
- **Cache persistence** — SQLite databases and thumbnails were being silently wiped on every app restart because the cache directory (`userData/cache`) collided with Electron's internal HTTP cache. Moved to `userData/video-cache`.
- **Thumbnail records lost on rescan** — `INSERT OR REPLACE` in SQLite triggers `ON DELETE CASCADE`, destroying thumbnail records on every scan even when not intended. Switched to `ON CONFLICT DO UPDATE` (true in-place upsert, no cascade).
- **Thumbnail migration skipped** — filesystem migration from `.video-cull-thumbs` to the cache dir was gated on DB records existing, so it silently no-ops after a JSON→SQLite migration (which skips thumbnails). Now checks the filesystem directly.
- **Thumbnails stored flat** — all folders' thumbnails were written to a single `thumbs/` directory. Now organised per-folder as `thumbs/<folder-name>/` matching the DB filename.
- **`saveCacheChunked` never called** — bulk saves in the initial scan used the blocking single-transaction path instead of the chunked async path.

## [1.4.0-alpha.1] - 2026-04-10

### Added
- **Initial SQLite migration** — replaced JSON caching with SQLite (`better-sqlite3`) and introduced per-folder DB cache files.
- **Legacy import path** — first-run migration for existing JSON cache data into SQLite.

### Changed
- **Cache architecture foundation** — introduced centralized cache module (`electron/cache.js`) and DB lifecycle management.
- **Thumbnail migration foundation** — moved thumbnail ownership into cache storage flow and updated scan merge behavior.

## [1.3.0] - 2026-04-09

### Changed
- **UI refinements** — updated accent and status colors (more vibrant keep/delete), subtler borders using alpha values, improved shadows and surface tones throughout
- **Deleted cards** — grayscale + opacity treatment makes marked-for-deletion videos visually recede in the grid; restores on hover
- **Filter pills** — active pills now use accent gradient with glow; keep/delete pills use solid status colors
- **Badge animation** — status badges (keep/delete) animate in with a pop on first appearance
- **Review mode** — counter and close button styled as matching pill/circle pair; keep/delete flash uses radial gradient

### Improved
- **Empty state** — redesigned welcome screen with glowing icon container, gradient title text, and pill-shaped open button

### Removed
- Internal preview modal component (was unreachable dead code; grid play button opens review mode directly)

## [1.2.0] - 2026-04-09

### Added
- **Grid play button opens review mode** — clicking the play button on a video card now navigates directly to review mode and starts playback, instead of opening a separate preview modal.
- **Fully configurable keybindings** — all shortcuts can now be recorded as real key combinations (Esc, Delete, Ctrl+key, etc.) in Settings → Keybindings. Includes conflict detection and a Reset to Defaults button.

### Changed
- Keybindings settings panel reorganised into logical groups (Navigation, Decisions, Playback, While Playing, Preview, Global).
- "Play / Pause (Enter)" renamed to "Play / Pause (alternate)" to avoid implying the key is fixed.

## [1.1.0] - 2026-04-08

### Added
- **Bookmarks** — press B while playing to drop a bookmark at the current position. Bookmarks persist across sessions and appear as clickable chips below the player (click to seek, hover to reveal remove button). A count badge shows on the thumbnail strip when a video has bookmarks.
- **Playback speed controls** — `[` / `]` step through 0.5×, 0.75×, 1×, 1.25×, 1.5×, 2×. Speed is shown as an overlay badge and persists as you move between videos in the same session.
- **Keyboard shortcuts overlay** — press `?` anywhere to open a reference of all shortcuts.

### Fixed
- Rare crash (black screen / render process gone) that could occur while interacting with the video player during playback. Root cause: frequent React re-renders of the Video.js player stack triggered a native access violation in Chromium's media pipeline.

## [1.0.0] - 2026-03-01

Initial release.
