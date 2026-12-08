# Mikiedi roadmap (recorded todos, no work started)

## Multi-user safety pass over the queue-era features
Go back through everything shipped since the Draft tab queue work and
make sure the features are "mostly multi-user safe" (Wyatt, 2026-12-07,
v0.6.8 item 3). In scope: the draft queue (queue/unqueue/queueAuto —
`state.queued` is keyed by slug only, so two Cadets sharing a bridge
would collide), the namespace prefix remap (plan/apply walk the whole
space's pages with no per-user scoping), live-add (a page:saved from
another user's session queues into this bridge's queue), and the
three-version baseline model itself (baselines are per-bridge, not per-
user).

## Queue namespace prefix — follow-ups
Shipped in v0.6.8 (config `mikiedi.prefix`, default "Cadet", empty =
disabled; Lua-side bare-slug mapping; plan → confirm → apply rename
flow). Not yet done:
- The page open in the editor should be reloaded after a remap (the
  confirm dialog says so; nothing enforces it).
- Cross-references between memory pages keep bare slugs (correct for
  Cadet), but SB-side wiki-links in prefixed pages still point at the
  old bare names.
- The remap counts and progress live in flash notifications only; a
  progress surface inside the dialog is not possible with SB dialogs.

## "New" indicators in SilverBullet
Add indicators in SilverBullet for pages that were added by Cadet/the
assistant but have not been viewed by the user yet in SB/Mikiedi.
(recorded from Wyatt's Draft tab feedback, 2026-12-04)

## Multi-Cadet import/export + offline editing sessions
The Draft tab already supports an editing session while the bridge is
offline (drafts live in the SB copy; nothing needs Cadet reachable until
publish). Extending from there:
- Import/export another Cadet assistant's memory through the same
  publish/draft machinery.
- Manage multiple Cadets' memory from one space (per-Cadet baselines).

(recorded from Wyatt's Draft tab re-explanation of purpose, 2026-12-04 —
"though none of that needs to be implemented right now, that's more of a todo")
