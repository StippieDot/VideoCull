# Architecture

- [overview.md](overview.md): subsystems, state ownership, invariants, direction and open questions. Start here.
- [decisions/](decisions/): architecture decision records.

| ADR | Title | Status |
|---|---|---|
| [0001](decisions/ADR-0001-change-boundaries-only-with-feature-work.md) | Change module boundaries only inside feature work | Accepted |
| [0002](decisions/ADR-0002-preload-bridge-and-central-ipc-registration.md) | Preload bridge as the security boundary; IPC registered centrally in main.js | Accepted |
| [0003](decisions/ADR-0003-checked-javascript-backend.md) | Checked JavaScript backend; real TypeScript only behind a decision gate | Accepted |
| [0004](decisions/ADR-0004-single-cache-worker-and-additive-schema.md) | All cache I/O through one cache worker; schema changes are additive | Accepted |
| [0005](decisions/ADR-0005-processing-outside-react-with-per-run-cancellation.md) | Heavy processing stays outside React, with per-run cancellation and one pause authority | Accepted |
| [0006](decisions/ADR-0006-plain-function-backend-modules.md) | New backend modules are plain functions with injected I/O | Accepted |
| [0007](decisions/ADR-0007-main-process-run-ownership.md) | Main process owns processing runs and session invalidation in one place | Accepted (not yet implemented) |
| [0008](decisions/ADR-0008-persistent-library-open-from-cache.md) | Sessions open from the cache and verify the folders in the background | Accepted |
| [0009](decisions/ADR-0009-local-cache-for-network-sources.md) | Cache databases stay local for network sources | Accepted |

The roadmap ([roadmap.md › Architecture Rules](../roadmap.md#architecture-rules)) remains the source for planned modules and per-feature boundary changes. These documents record the decisions themselves and the current state of the code.
