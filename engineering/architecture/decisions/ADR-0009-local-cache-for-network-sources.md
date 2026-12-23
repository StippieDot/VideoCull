# ADR-0009: Cache databases stay local for network sources

- **Status:** Accepted, 2026-12-18; journal mode decided from measurements, 2026-12-23.
- **Related:** [ADR-0004](ADR-0004-single-cache-worker-and-additive-schema.md), [ADR-0008](ADR-0008-persistent-library-open-from-cache.md); backlog #1

## Context

Each loaded folder has a SQLite cache DB. Where it lives depends on the cache mode:

| Mode | DB location for a folder on a share |
|---|---|
| Centralised (default) | the local profile, or a chosen local folder |
| Per-drive | a folder on the same drive; for a mapped network drive that is the share |
| Distributed | `.videocull` inside the video folder, so on the share |

All modes are kept (see `AGENTS.md`). Every cache DB is opened with `journal_mode = WAL`. SQLite documents
that WAL needs shared memory between connections, so machines sharing one DB over a network file system
cannot use it safely (<https://sqlite.org/wal.html>). The alternative, a rollback journal
(`journal_mode = DELETE`), needs only file locks but creates and deletes a journal file on every commit.

## Decision

1. **Default placement is local.** Centralised mode stays the default, so a new user's caches for network
   sources are local. Per-drive and distributed mode put the DB on the share only when the user chose them;
   the distributed-mode confirmation already warns that it is not recommended.
2. **WAL everywhere.** The journal mode does not depend on where the DB is. With one machine using the
   cache, WAL worked on both measured mounts, and `DELETE` made review edits on the cloud mount take about
   2 s each.
3. **Moving out of a network cache carries the data.** Changing the cache location goes through
   `migrate-cache-settings`, which copies each known folder's cache before the new location is committed
   (`commitCacheLocationSettings`). Starting with empty caches happens only when the user picks that option
   in the migration prompt.

## Known limits

- Two machines writing the same distributed or per-drive cache stays unsupported: WAL does not protect that
  case and can corrupt the DB.
- Not tested: a real SMB share, a connection lost during a write, and two machines on one cache.

## Measurements

Taken 2026-12-18 with synthetic DBs and 12 test videos (152 MB), one machine. SFTP and Google Drive are
drive-letter mounts by the same client; presenting them to Windows as a local or a network disk made no
meaningful difference, so the network-disk run is shown. The videos had just been copied, so reads are warm;
cold scan times are in [ADR-0008](ADR-0008-persistent-library-open-from-cache.md).

| Measurement | Local disk | SFTP mount | Google Drive mount |
|---|---|---|---|
| WAL: write lock enforced, read during write, DB intact after a killed writer | yes | yes | yes |
| 50 one-row commits, WAL / `DELETE` | 1 ms / 114 ms | 7 ms / 1.4 s | 7 ms / 105 s |
| Save 2,000 cached rows again, WAL / `DELETE` | 62 / 76 ms | 60 / 111 ms | 65 ms / 18.7 s |
| 72 thumbnails written to the same drive, 1 / 2 / 4 videos at once | 5.3 / 2.9 / 2.0 s | 6.8 / 3.7 / 2.5 s | 154 / 74 / 35 s |

On the Google Drive mount creating a file takes about 2 s. That cost is per file, so parallel work scales
and a hard-disk style cap would slow it down.

Still to measure: a large local library, an internal HDD and a USB HDD.
