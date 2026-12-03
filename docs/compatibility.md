# Compatibility

## Tested

| Component | Version | What was tested |
| --- | --- | --- |
| Cadet assistant | 0.13.x (self-hosted) | plugin loader manifest rules, route dispatch, ingress bearer verification, `memory v3 rebuild-index` CLI — live-verified in daily use since 2026-11-17 |
| Op engine | this repo | `bun test` — 74 unit tests over the full conflict model (publish/adopt/conflict/resolve/delete/sync/refresh/versions/retention) against real temp-disk stores |
| SilverBullet | 3.0.1 (multi-space) | live-verified in daily use since 2026-11-17: full publish/refresh/conflict/delete/undo/redo cycles, the side panel across docks, arbitration with native sidebars/Workbench, retention, demo-free E2E. Earlier development was against SB 2.x documented APIs; the 3.0.1 migration (2026-11-29) is when everything went live-verified. |

## Known gaps and caveats — stated, not hidden

- **The panel's arbitration layer couples to SilverBullet 3.0 internals.** The panel coexists with native sidebars and the Workbench by watching SB's own DOM (`.sb-nav-root-*` class toggles, `#sb-top` spacer mirroring, panel config persistence). Every mitigation degrades to native SB behavior if the internals change (failures observed so far have been visual, never data loss), and the arbiter re-derives from the live DOM each cycle — but **re-verify the whole arbitration layer after any SilverBullet upgrade.**
- **Panel slots are left/right sidebars only.** Bottom and modal docks were removed in v0.5.5 (SB modal displacement deadlocked across dock switches and reloads, unfixable from plugin space); a persisted bottom/modal dock setting normalizes to the right sidebar.
- **`@mycadet/plugin-api` vs `@cadetai/plugin-api`:** the public docs use the `@cadetai` name; the installed runtime enforces `@mycadet/plugin-api` as the peer dependency. This repo declares the runtime-checked name (that is what the loader verifies) and the code never imports the package — it uses the documented environment variable for workspace resolution — so the docs/runtime naming gap cannot break the plugin.
- **Host layouts:** tested pattern is Cadet self-hosted on Linux with SilverBullet on the same host or reachable over HTTPS. Cadet Cloud hosting is untested (plugin ingress availability there is a platform question).
- **Body size limits:** the gateway enforces request-body limits; publish one page per request (the default flow does) rather than batching a whole space.

See also [security.md](security.md) for the trust model and token handling.
