## 0.6.8 — 2026-12-07

Wyatt's third 8-item round on the Draft tab:

- **The Changes section is now the Queue (item 1).** Section title, help,
  dialogs and flash messages renamed; mechanics unchanged.
- **Conflict rows highlight when you read the page (item 2).** Root cause
  in the demo: the fake conflict row's slug was `wyatt-kuhus` while the
  real page is `wyatt-kuhns` — the 1.2 s current-page poll can only ever
  highlight a row whose slug matches the page name. Demo slug corrected;
  the live-path machinery (poll → row match → highlight/expand/pager jump)
  was already sound. **New pages live-add to the queue:** the client's
  `page:saved` event (Lua `event.listen` on a wildcard key, filtered to
  page:saved) reads the saved page and calls the new bridge op
  `queueAuto`, which queues a page ONLY when Cadet does not know it yet
  (no memory copy, no recorded baseline, no publish history, not already
  queued, valid slug) — so ordinary saves never queue anything, and a
  brand-new page with any non-whitespace content queues the moment it is
  saved.
- **Queue namespace prefix (item 3).** New Settings field
  (`mikiedi.prefix`, default pre-filled `Cadet`, empty = disabled): this
  space's Mikiedi pages live under `<prefix>/<name>` (SilverBullet
  folders), while the bridge keeps seeing the BARE slug — Cadet memory,
  baselines, the queue and all engine state are untouched by the prefix.
  Mapping is Lua-side (`mikiedi.page_slug` / `mikiedi.slug_page`) and
  threaded through every command: add-to-draft, the picker, queue-for-
  deletion, refresh, pull, resolve, revert, undo/redo, the shortlist (the
  queued-deletion sweep now compares bare slug to bare slug), panel
  payload and the current-page poll. Saving a prefix change confirms
  first with the exact number of pages that will move, renames
  (write-new-then-delete-old; a failed write never destroys anything;
  existing targets are skipped), shows progress as flash notifications
  every 10 pages, and reports `remapped X of Y` at the end. Cancel keeps
  the old prefix and persists nothing. Multi-user safety of the new
  queue features is a roadmap follow-up.
- **Solid green dot (item 4).** The + badge is solid green background
  with a white + (was lime-on-transparent); the red − badge matches
  (solid red, white −).
- **Pill fixes (item 5).** The aardvark-notes demo row carried
  hand-authored stale pills (`add add off add off`) from an older
  vocabulary — engine math was correct (3-line all-add page = all green);
  all demo pills arrays are now engine-plausible page-fifths values.
  Pills are a fixed 4px wide (`flex: 0 0 4px`), so fractional-DPR scaling
  cannot render them unevenly.
- **"Only show changes" stays right (item 6).** The expanded-diff footer
  is a space-between flex; with the tab selector absent the label was the
  only child and slid left. It now carries `margin-left: auto`.
- **More demo entries (item 7).** `range-log` (new, all green),
  `sunday-buffer` (changed with frontmatter PRESENT and UNCHANGED —
  metadata tab with no accent dot), `stale-checklist` (second queued
  deletion, metadata dot), `sync-drift` (error from the body, metadata
  tab with no dot).
- **Dynamic More button (item 8).** The notification banner's More check
  ran once per render; narrowing the sidebar afterwards truncated text
  with no button. The check now re-runs on window resize and via a
  ResizeObserver on the banner.

PLUGIN_VERSION aligned to 0.6.8. 160/160 tests in the plugin tree and the
public clone.
## 0.6.7 — 2026-12-07

Wyatt's 8-item round on the Draft tab:

- **No more grey pills (items 1–2).** The change map now divides the ENTIRE
  page into fifths, not the diff: added lines map by their position in the
  new page, removed lines by their position in the old page, metadata
  ignored. A fifth with changed lines is green when additions outnumber
  deletions and red otherwise — an exact tie defaults to removed, and the
  `mix` state is gone entirely. A fifth with no changed lines reads faint
  (unchanged); fifths that hold no lines at all (pages shorter than five
  lines) inherit the page-level verdict, so a one-line new page reads all
  green. `pillBands` signature changed to `(hunks, oldCount, newCount)`.
  Queued-deletion rows read all five pills red — the whole page is going
  away.
- **Draft-queue commands (item 6).** The page commands are draft-oriented
  now: `Mikiedi: Add current page to draft` and `Mikiedi: Add page to
  draft…` stage a page for the NEXT Publish (a new `queued` state + queue/
  unqueue/queueList ops; a queued page always lists in the Changes list,
  even when its content matches the baseline, and any settled publish
  clears the entry). `Mikiedi: Queue current page for deletion` replaces
  the do-now delete: the SilverBullet copy goes now, the Cadet deletion
  carries when the queued-deletion row is published (same CAS-guarded
  machinery as sweep-detected deletions).
- **Remove button for new pages (item 5).** Pages created here but never
  published read BOLD and carry a green + dot; their row button REMOVES the
  page from the changes list (dismiss — the page stays in SilverBullet and
  reappears if it changes again) instead of reverting. Queued rows unqueue
  via the same button. `Mikiedi: Panel drafts clear` now reads the page
  itself when the panel doesn't pass content.
- **Highlighter dots (item 8).** A 14px circular badge sits between the
  checkbox and the page name: highlighter green with a + for created/
  queued rows, red with a − for queued deletions.
- **Minus icon (item 7).** The revert/remove button's X glyph is now a
  single horizontal stroke (`M5 12h14`) — the middle ground between the
  undo arrow and the X.
- **Metadata tab selector hides (item 3)** when a page has no frontmatter:
  the expanded diff shows content only, no content/metadata segmented
  control at all (rows with frontmatter keep both tabs).
- **Top page selector persistence (item 4).** The duplicated show/pager row
  stays visible as long as the list overflows its scroll box at all —
  navigating to a far page no longer randomly hides the top selector just
  because the bottom one happens to be in view at that scroll position.
- Tests: `pillBands` unit tests rewritten for the new signature and
  semantics; five new draft-queue tests. 101/101 (workspace) and 154/154
  (clone).

## 0.6.6 — 2026-12-07

- **All five change-map pills always visible (Wyatt).** Rows with no content
  diff show five faint pills instead of an empty box; an unchanged fifth is
  faint grey (`.mk-led.off`, rgba(128,128,128,.22)) rather than missing.
- **X→chevron spacing tightened.** `.mk-ebtn` narrowed 26→22px with -4px
  margin, glyph gap 17→7px to match the ledbox→X rhythm; the right-edge
  hit-area stretch is kept.

## 0.6.5 — 2026-12-07

Wyatt's 10-item round on the v0.6.4 Draft tab:

- **Change-map pill rule corrected (items 1–2).** The 25% threshold now runs
  over a fifth's CHANGED lines only: a pill rounds green when >25% of the
  fifth's edits are additions, red when >25% are deletions — no dominance
  ratio and no near-full-rewrite requirement. When both colors cross 25% the
  larger share wins (an exact tie stays grey); below both thresholds the
  fifth is genuinely mixed → grey. `pillBands` moved to module scope and is
  exported for direct unit tests. The LED container is rectangular (4px
  radius instead of full-pill, so its corners stop fighting the row's pill
  chips), fixed at 18px height (halfway between the row icons and the status
  chips) instead of stretching with the row, with slightly smaller pills.
- **Dialog button convention (items 3, 5).** `popupFoot` now enforces the
  ordering: the affirmative sits RIGHTMOST in the accent color (warn/critical
  when the primary action is destructive), alternatives to its left in plain
  grey. Fixed the queued-deletion chip dialog passing a second OK-shaped
  button (the duplicate-OK bug) and a stray second Cancel in the multi-page
  revert prompt.
- **Show defaults to 10 entries (item 4)** in both pager rows and the
  fallback.
- **Filter bar (item 6).** The search box is a third narrower (max 213px),
  and when the panel gets thin the label+box group wraps to its own line
  under the title instead of the label being clipped at the panel edge.
- **Update banner and version dot unified (item 7).** One `updateAvailable()`
  source of truth now feeds both the boot banner and the dot; demo mode's
  fake release is computed one minor version ahead of the installed version
  so both trigger, and the standalone fake demo update banners are gone.
- **Metadata tab dot (item 8).** An accent dot on the diff viewer's Metadata
  tab whenever frontmatter is altered by the diff. Deliberately sticky — no
  view-tracking.
- **Conflicts badge matches the tab (item 9).** The demo poll returned 2
  conflicts while the demo payload had 3; the poll now returns the identical
  list, so the badge and the tab cannot disagree.
- **Queued deletions restyled (item 10).** No more "deleted" chip: the row
  itself is the indicator — struck-through grey title on a lightly
  greyed-out row.
- PLUGIN_VERSION aligned to 0.6.5 (was left at 0.6.3 through v0.6.4).
- The v0.6.4 op-engine changes (pill engine, queued deletions, synced-dropout
  rule, `baselined` flag) that shipped live on 12/07 are included in this
  commit's src/test sync.

## 0.6.4 — 2026-12-07

Draft tab round (Lua library; engine changes landed live and are included in
the 0.6.5 commit's src/test sync):

- **Five-pill percent change map** replacing the 7×3 LED block; real queued
  deletions (sweep, ops, CAS-guarded delete publish, revert-restore); the
  synced-dropout rule (a draft that byte-matches Cadet's actual copy drops
  out of the list and the baseline re-anchors); panel-scoped `[hidden]` CSS
  fix; white-on-red danger buttons; X revert icon; flex filter bar.

## 0.6.3 — 2026-12-07

Platform-race resilience, same evening as the Cadet 0.14.1 upgrade fallout:

- **Empty-body 400 retry.** Cadet 0.14.1's bun app-server hop intermittently
  corrupts chunked HTTP/1.1 request bodies while re-proxying them to the
  gateway (a duplicated chunked terminator; captured byte-level). The
  gateway's HTTP parser answers a bare `400 Bad Request` with an EMPTY body
  and closes. App-level 400s always carry a JSON body, so an empty one
  uniquely identifies the platform race rather than a bad payload.
  `mikiedi.call` now retries up to three attempts in that case (the closed
  connection is discarded by the gateway's `Connection: close`), with a
  `mikiedi._proxy_400_retries` counter. The server-side fix is the
  gateway-forwarder shim on VPS-3 (bridge URL bypasses the app server);
  this retry is defense-in-depth until upstream is fixed.
- Version bumps only; no route or op-engine changes.

## 0.6.2 — 2026-12-04

Wyatt's 9-item round on the Draft tab:

- **Reliable current-page tracking (1):** the highlight used the payload's
  `slug`, a snapshot from the last data build — it went stale (or pointed at
  the wrong page) the moment you navigated. The Draft tab now polls the
  editor's live current page every 1.2 s (via the new `Mikiedi: Panel
  current page` command; the client editor API has no getCurrentPage
  syscall). Arriving on a listed page highlights it, auto-expands its diff,
  and jumps the pager to whichever page holds the row. Leaving the page
  auto-collapses it again — unless you expanded or collapsed that row by
  hand, in which case your choice sticks. Non-bridge pages (Library/,
  Mikiedi/, CONFIG) highlight nothing.
- **Expand/Collapse all (2):** the two buttons sit 2 px apart instead of the
  row gap, and their chevrons are 13 px with 2.75 stroke — thicker, not
  darker.
- **LED map is horizontal (3):** five horizontal bands (7×3 px) in a wider
  ~55×11 px pill, with 7 px of air before the row's revert button.
- **Full-height expand hit area (4):** the row's expand/collapse chevron
  stretches the full row height and reaches the right edge of the list
  (26 px wide, no side padding), so expanding is a fat target instead of a
  13 px icon.
- **Top page selector only when needed (5):** the duplicated "Show N items"
  row now appears exactly when the BOTTOM selector is scrolled out of view
  — it re-evaluates as the panel scrolls, so it hides itself again at the
  bottom of the list instead of squatting there permanently.
- **The row button really reverts (6):** the old X merely hid the row. It is
  now a revert button (undo-arrow icon) that restores the page to the
  on-file state, and its prompt states what it will discard, straight from
  the row's diff: "This will discard +37/-16 draft changes."
- **Dialog buttons, no dark patterns (7):** 8 px of air between option
  buttons; the default choice renders plain grey on the left, the
  deliberate action gets the accent (primary) or warn/critical (revert)
  color on the right.
- **Divider (8):** a hairline separates the Changes section from Recents.
- **Settings (9):** "Always show the top page selector" checkbox on the
  Settings screen (`mikiedi.draftDupAlways`), for anyone who wants the
  duplicate selector permanently visible.

## 0.6.1 — 2026-12-04

- **Draft tab rebuilt around three versions per page (Wyatt's re-explanation
  of purpose):** what Cadet actually has, what SilverBullet has on file as
  the Cadet state (the baseline), and the draft (the edited SB copy). The
  Changes list now shows ONLY pages whose draft differs from the baseline —
  a freshly synced space lists nothing until a page is actually edited. A
  never-published page whose copy matches Cadet's records its baseline
  implicitly on the first panel refresh (same bookkeeping as "Adopt Cadet
  state"), so the whole memory corpus no longer shows as [new].
- **Revert follows the same law:** restores the version SilverBullet has on
  file — last published content from the version store, or (for a
  never-published page) the recorded baseline recovered byte-for-byte from
  the synced copy when its hash still matches. If Cadet's copy has moved
  since the baseline, revert refuses instead of silently pulling.
- **Draft tab spacing tightened** (changes line, show/pager row,
  revert/publish row, Recents heading), row action buttons pulled together
  into a compact right-aligned group, LED map compacted into a small
  rounded rectangle of vertical LEDs, Filter label added before the search
  box, clickable chips gained a right arrow, expand/collapse-all use real
  chevron icons, collapsed rows point right, and "Publish (N)" hides the
  count when nothing is selected.
- **The draft window grows and scrolls:** the panel body scrolls as one
  document, so "show 50 items" is actually viewable; when the Changes list
  runs past the visible bottom, a copy of the show/pager row appears above
  the Select all row.
- Engine: `drafts` answers `unchanged` for baseline-matching pages and
  reports `implicitAdopt`; `revert` falls back to the recorded baseline
  with a drift guard. 89 tests green.

## 0.6.0 — 2026-12-03

- **The Draft tab: Mikiedi's first full user interface, replacing the
  command-first flow for the core publish/revert loop.** Tabs are now
  **Draft | History | Conflicts**; Draft is the default. History (the
  former Logs) and Conflicts remain dev UI for now.
- **Changes list:** every page changed here but not yet published, A-Z,
  with a fuzzy Filter box (native pages-style, grey `Page` placeholder) that
  matches titles first and diff content after. Rows carry a checkbox, a
  status chip when a conflict or error sent the page back to drafts (a
  conflict chip jumps to the Conflicts tab and scrolls to the conflict; an
  error chip opens the standard dialogue with its actions next to OK), a
  five-LED red/grey/green change map, a clear button (hides the row until
  the page changes again), and an expand chevron.
- **Expanded diff:** content vs metadata (frontmatter) selector, line
  numbers on the right, an only-show-changes toggle, a `+adds/-dels, net`
  summary above the diff, and a resizable diff box (drag the bottom-right
  handle; height sticks per row for the session). The page you are viewing
  is highlighted in the accent tone and auto-expanded once.
- **Pagination + actions:** `Show [N] items` with arrows; **Publish (N)**
  publishes the checkbox selection through the same validated, CAS-guarded
  engine as the commands; **Revert** returns the selection to what
  SilverBullet last published — read from the bridge's own version store,
  **never fetched from Cadet memory** (this is a restore, not a sync).
  Revert and clear both confirm through the standard dialogue.
- **Large-changeset guard:** on a cold-start corpus (many never-published
  pages) the panel caps diff text at the first 60 rows A-Z; further rows
  keep their status, counts and LEDs and show a note in place of the diff,
  so the list stays complete without an oversized payload.
- **Draft persistence rules:** a page whose last bridge verdict is a draft
  state (new / changed / conflict / error) stays in the list until the
  bridge actually resolves it — a refresh never silently drops an
  unresolved row; pages dismissed with X stay hidden until their content
  changes again. A baseline recorded without version content (adopt /
  no-change publish) reports as changed with an explanatory note instead of
  a misleading "new".
- **Recents** section is scaffolded but intentionally blank in 0.6.0.
- Engine: new `drafts` op (per-page status: changed/new/conflict/error, with
  content and frontmatter diffs computed against the last published
  version), `revert` op, and `clearDrafts` op (dismissal keyed to the local
  content hash — editing the page again brings the row back). 84/84 tests.

## 0.5.21 — 2026-12-03

- **Closing sidebars through their own close buttons (X) misrouted the next
  super-button tap to Mikiedi.** Four stacked causes, all fixed:
  1. `panelFe()` grabbed the first `.sb-panel` iframe in document order,
     including stale `mkClosed` zombie containers from the wrong side — the
     button then keyed its last-used check against a slot the user never
     touched. It now prefers the open panel and only falls back to zombies.
  2. ensure() derives its slot from the last-active side when no panel is
     open, instead of a zombie's slot.
  3. **The big one: every panel re-render re-injected the arbiter with FRESH
     state while the DOM button kept the previous generation's click
     closure.** After the second Mikiedi open in a session, the button read
     a dead state machine (its `lastUsed` frozen stale), so taps misrouted.
     Per-side arbiter state (`lastUsed`, `top`, the native handler/element
     stashes) now lives on `window` (`__mkLastUsed`, `__mkTop`,
     `__mkNavClick`, `__mkNavEl`) and is adopted by each new generation.
  4. The pane-added observer stamped `nav` even for hidden pane containers
     (SB re-materializes hidden `.sb-nav-root-*` elements when a panel
     boots); it now only stamps actually-visible panes.
- The native-reopen stash now covers BOTH sides every ensure tick (element
  `.click()` preferred, Preact handler fallback), so a native-last-used side
  can always be reopened — and a nav-last-used tap NEVER falls through to
  Mikiedi.
- Claim paths only mark panes `mkHidden` if they were actually visible, so
  closing Mikiedi no longer "restores" panes that were closed before the
  claim (which also tripped a spurious `nav` stamp).
- ensure() stamps `mk` while the panel is open and on top, covering M-button
  opens that reveal the existing zombie container (no addedNode = the
  panel-added observer never fired).
- Verified at 390px with real touch input, full matrix: workbench-first,
  panel-first, X-close paths, M-reveal of zombies, close-Mikiedi-then-tap.
  Zero console errors.

## 0.5.20 — 2026-12-03

- **Mobile: opening a native sidebar over the panel now CLOSES the panel
  (exclusive sidebars), instead of tucking it underneath.** The desktop
  stack semantics (hide the panel, reveal it when the pane closes) read as
  "Mikiedi always re-opens" on a phone: every native pane close revealed
  the panel again and handed the super button back. On ≤600px the yield now
  marks the panel closed (mkClosed), the pane takes the slot, and the
  native button stays after the pane closes. Desktop stacked behavior is
  unchanged (tuck + reveal still applies there).
- **The closed-state button follows native last use even when SilverBullet
  unmounts its own dock button.** The arbiter now stashes the native dock
  button's click handler while it exists; in the closed state with a native
  pane used last, our button replays that handler instead of reopening
  Mikiedi.
- **The close-transition no longer stomps last-used while a native pane
  shares the slot** (the wasOpen stamp is skipped when a pane is visible),
  so yielding to a native pane keeps the side native.
- **Mobile: panes hidden by an M-button claim stay hidden when the panel
  closes** — SilverBullet's displacement restore no longer flashes the pane
  back after closing Mikiedi.

Verified at 390px with real CDP input (panel open → workbench over it →
native button owns → tap closes pane → panel stays closed → tap reopens
pane; M reclaims; desktop claim/stack/reveal and the [main][spacer] shape
unchanged). Plugin Lua compiles clean (luac) and loads with zero client
errors.

## 0.5.19 — 2026-12-03

- **Super button honors native last-used semantics.** After closing the
  panel, the button used to come back as Mikiedi's even when the last thing
  used on that side was a native sidebar — tapping it always reopened
  Mikiedi. The arbiter now tracks last use per side: opening/closing a
  native pane hands the side to SilverBullet's button (tapping reopens the
  pane, and it STAYS native after the pane closes); opening/closing the
  panel hands it back to ours. Verified at 390px with real CDP input across
  the full open/close/handover/reopen matrix; desktop reserves unchanged.

## 0.5.18 — 2026-12-03

- **Super button survives close.** The stand-down rule handed the side to
  SilverBullet's native mobile button whenever one existed — but that button
  cannot reopen Mikiedi, so after closing the panel the top-bar button went
  dead (pressing it did nothing). It now hands over only when a native pane
  is actually VISIBLE on that side; closed with no pane means ours stays and
  reopens the panel. Verified with real CDP input: open → close → reopen,
  all from the button.

## 0.5.17 — 2026-12-03

- **Mobile: the top bar no longer shifts while the panel is open, and the
  super button is no longer pushed off-screen.** On ≤600px both native panes
  and plug panels FLOAT over the content, but SilverBullet still adds its
  own `#sb-top` `panel` reserve child (the panel's width) whenever a plug
  panel is open — main collapsed to 0 on a 390px viewport and the 44px
  super button landed past the right edge, invisible (both reported
  together as "bar shifts left when open" + "super button hidden while
  open"). `fixTopBar` now reserves nothing on mobile: SB's panel child is
  hidden and our `mk-top-spacer` is never added. Desktop reserves are
  unchanged.

## 0.5.16 — 2026-12-03

- **Resizer drag died when the pointer crossed into the panel iframe.**
  `clientX` is relative to the TARGET document's viewport, so once a drag
  crossed the iframe boundary, move events carried iframe-space coordinates
  against a parent-space anchor — the width slammed into the 200/640 clamp
  and the drag went dead with a 1px stutter. The drag is now anchored on
  `screenX`, the same OS-space value in both documents. (Repro must use real
  input: synthetic `PointerEvent`s dispatched at a document never cross the
  iframe boundary, which is why every synthetic test passed.)

## 0.5.15 — 2026-12-03

- **Zombie panel config cleared on close.** The arbiter only injects when a
  panel iframe boots, so before the first panel render of a session nothing
  corrected SilverBullet's stale top-bar shapes: a non-destructive close
  left the panel config in place, SilverBullet kept its top-bar reserve
  across reloads, and the FIRST workbench click of a session shifted the
  bar. Closing a panel with no navigator pane sharing its slot now asks the
  arbiter to fully clear the panel state (`editor.hidePanel` from the parent
  context — safe because the marker only exists when no pane can be
  destroyed by the call).

## 0.5.14 — 2026-12-03

- **`fixTopBar` is fully state-derived, and v0.5.13 shipped a fatal splice
  bug.** v0.5.13's Lua-spliced arbiter string carried one extra close brace
  that killed the ENTIRE arbitration script at runtime — the inner script is
  built by string concatenation and only JS-parses when the browser
  executes it, so the panel script's compile check passed while the arbiter
  silently died (that was the real cause of the opposite-direction top-bar
  shift). `fixTopBar` now derives everything from live state: hide pane
  spacers by real pane visibility, hide SilverBullet's stale top-bar
  `panel` reserve when no panel is actually open, and reserve the visible
  panel's width when SilverBullet hasn't. Repo now ships
  `bin/mk_syntax_check.mjs`, which validates both the assembled panel
  script AND the arbiter's runtime text.

## 0.5.13 — 2026-12-03

- **Top-bar reconcile.** When the arbiter claims a pane's slot, SilverBullet
  keeps the pane's `sb-nav-spacer` and never adds the panel's own top-bar
  reserve, so `#sb-top`'s columns stop matching the real layout and buttons
  drift (reported as the top bar shifting left). `fixTopBar()` hides the
  spacers of panes the panel hid and reserves the visible panel's width
  when SilverBullet hasn't.

## 0.5.12 — 2026-12-03

- **Panel take-back after an arbiter yield rebuilt nothing.** A re-render
  whose HTML matches the mounted panel is a no-op in the SilverBullet
  client: after the arbiter yielded to a native pane, reopening the panel
  re-rendered byte-identical HTML, the iframe never rebuilt, and the panel
  stayed invisible until a full page reload. The per-render nonce comment
  is now UNCONDITIONAL (it was demo-mode-only), so every re-render rebuilds
  the iframe.

## 0.5.11 — 2026-12-03

- **N-pane arbitration.** The arbiter treated the first `.sb-nav-root-<side>`
  it found as *the* navigator pane. SilverBullet keeps one pane per side
  today, but the model must not assume it: the arbiter now enumerates every
  pane in a slot and treats them as one native stack — claiming the slot
  hides all of them (each marked), yielding and close-restore show all of
  them, and the external-close rule hands the slot back to the panel only
  when every pane is hidden. Verified live, including a synthetic
  two-panes-per-slot exercise.

## 0.5.10 — 2026-12-03

- **Native panes re-appear while Mikiedi holds the slot.** Opening the
  Workbench / search / navigator from the top bar made the layout reserve
  space but the pane never appeared unless Mikiedi was closed first. Root
  cause: SilverBullet re-shows a navigator pane by CLASS-TOGGLING the
  persistent `.sb-nav-root-*` element (an open native view adds
  `sb-nav-root-native`) — no node is added — while the arbitration script
  had pinned it with an inline `display:none` (which outranks any
  class-based show) and only watched for ADDED nodes. The observer now
  inspects attribute changes on a pane it hid: any external re-show hands
  the slot back (last-opened-wins, as designed). The mirror case is also
  handled: while the native pane is on top, an external write of
  `display:none` (our own writes in that state set `''`) reveals the panel
  underneath.
- Verified live: panel open -> Workbench opens over it -> pane close
  restores the panel; repeated toggles clean; panel re-show takes the top
  back; panel on the opposite side coexists untouched; closed panels stay
  closed; dock switch unaffected.

## 0.5.9 — 2026-12-03

- **Ghost dot on the refresh button fixed.** The err dot's
  `display: inline-block` rule outranked the browser's built-in
  `[hidden] { display: none }`, so the badge rendered even after JS marked
  it hidden (cleared state = default accent blue, empty title — a dot with
  nothing behind it). Added `.mk-errdot[hidden] { display: none; }`; every
  other hidden-able element already had this override. A panel left open
  across a demo-off toggle self-corrects on its next poll.
- **Spin direction inverted.** The mirrored icon's arrow runs
  counterclockwise, so `mk-spin` now rotates -360deg to match.

## 0.5.8 — 2026-12-03

- **Refresh icon mirrored.** With the error dot anchored to the icon's
  top-right corner, it covered the icon's arrowhead (which pointed there)
  and read as a plain circle. The icon is now mirrored horizontally — the
  arrowhead moves to the top-left corner, leaving the badge corner clear.

## 0.5.7 — 2026-12-03

- **Refresh-button error dot anchored to the icon.** The dot sat at
  top -2px / right -4px of the 24px button, which put it in the gap between
  the refresh and settings buttons. The 16px icon is inset 4px inside the
  button, so the dot now anchors INSIDE the button (top 2px, right 2px),
  overlapping the icon's own top-right corner — placement holds at any
  scale because it tracks the icon, not the surrounding chrome.
- **Version-update dot reverted.** The v0.5.6 tuck was meant for the
  refresh button only; the version badge's original placement (top -3px,
  right -6px) was already correct and is restored.

## 0.5.6 — 2026-12-03

- **Version-update dot tucked in.** The dot on the version badge floated
  above and to the right of the text (top -3px, right -6px), reading as a
  stray dot between the badge and the panel's icon row. It now anchors to
  the version text's own edge (top -2px, right -2px), so placement holds at
  any screen scale instead of drifting with the surrounding chrome.
- **Dock menu selected marker follows the real placement.** The dock menu
  marked whichever placement the panel payload's cached snapshot claimed —
  a dock move re-renders from that cache, so the old placement stayed
  highlighted. The cache's dock field is now synced to the slot actually
  being rendered, and the menu prefers the iframe's own data-slot (the DOM
  truth) over the snapshot.

## 0.5.5 — 2026-12-03

- **Dynamic "More" on notices.** The More button on single-line-clamped
  banner notices is no longer driven by a hardcoded character threshold —
  it now appears whenever the clamped text actually overflows its one-line
  box (scrollHeight vs clientHeight after render). Any notice that trails
  off mid-sentence now offers the full text, regardless of length.
- **Refresh-button error dot resized.** The bridge-error dot on the refresh
  button now matches the version-update dot (7px). It previously reused the
  conflicts-counter badge style (14px), which looked oversized since it
  never carries a count.
- **Bottom and modal docks removed.** SilverBullet's modal displacement
  machinery deadlocked across dock switches and reloads (session softlocks
  unfixable from plugin space). The dock switcher now offers left and right
  sidebars only, and a persisted bottom/modal dock setting normalizes to
  the right sidebar.

## 0.5.0 — 2026-11-29

- **Rebuilt against SilverBullet 3.0.** The panel is now a full sidebar in
  the 3.0 design language: header with the product name in the accent color,
  the version beside it, and the native-style pane controls on the right.
- **Pane switcher.** The panel can be docked left, right, bottom, or opened
  as a floating window — the same placements as SilverBullet's own
  navigator. The choice is remembered across reloads, and closing with the X
  reopens in the same place.
- **Tabs and hidden screens.** The body now has two tabs — Logs (version
  history, diffs, undo/redo, operation log) and Conflicts (resolve keep
  Cadet's / publish this space's inline) — plus Settings, Help, and
  Changelog screens reachable from the header version, the gear, and the
  Help button.
- **Settings moved into the panel.** All Mikiedi settings (bridge URL and
  token, pull exclusions, auto-refresh, log and version retention) live in
  the panel's Settings screen and persist through `config.persist` into
  `Library/Config`. The Workbench Configuration tab no longer lists a
  Mikiedi category. The bridge token is write-only and is never displayed
  back.
- **Update check.** The panel checks the repo's GitHub releases (cached for
  an hour in client-side storage). A red dot appears on the version when a
  newer release exists; clicking the version opens the changelog screen
  listing installed and latest releases. With no releases it says so and
  links the releases page.
- **Live sync indicator.** The refresh button polls the bridge (through Lua,
  so the token never enters the panel iframe): it spins while a retrieval
  refresh runs — including background ones — and turns into a red error dot
  with a tooltip when the bridge is unreachable. Single transient failures
  (tab wake-ups, boot races) do not light the dot.
- Requires SilverBullet 3.0+ (panel slots lhs/rhs/bhs/modal, `config.persist`,
  `sandboxFetch`). The bridge token no longer needs the Workbench; on 2.x
  builds the panel falls back to inline theme sampling but the new screens
  depend on 3.x APIs.

## 0.4.0 — 2026-11-24

- **Workspace-root files are bridge pages.** `NOW.md`, `SOUL.md`,
  `IDENTITY.md`, and `HEARTBEAT.md` at the Cadet workspace root are exposed as
  lowercase slugs (`now`, `soul`, `identity`, `heartbeat`) everywhere pages
  are listed, fetched, published, diffed, and versioned. They are plain
  Markdown without frontmatter (concept-page validation does not apply to
  them) and cannot be deleted through the bridge — they are load-bearing
  assistant files. Root mapping requires `CADET_WORKSPACE_DIR`; without it the
  slugs simply do not appear.
- **Panel follows the SilverBullet theme.** The panel HTML now carries the
  `#sb-theme` container, so the client injects the active theme's CSS into the
  iframe, and all panel colors use theme variables (`--root-color`,
  `--tone-*`, `--ui-surface-border-color`, …). Light and dark schemes both
  render correctly.
- **Panel Help button opens real help.** The button now invokes
  `Mikiedi: Open help` (which creates the `Mikiedi/Help` page with full
  instructions) instead of navigating straight to a page that may not exist —
  the old path could leave a blank page behind.

## 0.3.0 — 2026-11-18

- **Multi-session resiliency.** Cross-process op lock (exclusive lockfile,
  stale-break only for dead holders) alongside the in-process mutex; CAS
  window narrowing (the canonical file is re-hashed immediately before every
  atomic write/delete/resolve, so an external Cadet-side writer racing inside
  the op aborts as a conflict instead of being clobbered); a multi-tab stomp
  guard (a publish from a different editor session within 90s of another
  session's publish returns a `stale-editor` advisory — nothing written,
  refresh first); op failures are now journalled alongside successes.
- **Version history.** Every successful publish/resolve/undo/redo records the
  new state (and a tombstone on delete) into a per-page version store
  (`data/versions/<slug>/`); first write of a page seeds its pre-bridge
  content. Identical republishes dedupe.
- **Undo/redo.** Git-style per-page stacks: undo/redo step the Cadet page
  back/forward through recent states (including restores of deleted pages);
  any new edit clears the redo stack. Undo/redo of deletes restores content
  and re-establishes baselines.
- **Diff engine.** In-house LCS line diff (zero new dependencies) returning
  git-style hunks.
- **Panel diff viewer actually renders in the browser.** SilverBullet serializes
  pure-Lua tables to the panel script in its `arrayPart`/`stringKeys` wrapper
  form; the panel now unwraps that before the numeric-key normalization, so
  the diff selector populates and hunks render with add/del/context coloring.
- **New bridge ops:** `log`, `versions`, `diff`, `undo`, `redo`, `prune`.
- **Retention configuration.** Two independent policies — log retention and
  version retention — each an amount plus a unit (seconds/minutes/hours/
  days/years, or `forever`/`never`). `never` on the log stops recording new
  journal entries (history is kept until a prune; pruned lines are archived
  to `journal-archive.jsonl`, never silently destroyed). `never` on versions
  records no history and disables undo/redo. Pruning is lazy-safe and
  available as an explicit op.
- **SilverBullet panel (`Mikiedi: Show panel`).** Right-hand panel with the
  recent operation log (timestamps, outcomes color-coded, click-through to
  pages), per-page version list, a git-style +/− diff viewer with selectable
  comparisons, undo/redo buttons, and a toolbar: Config (opens Workbench
  Configuration), Help (Mikiedi/Help page, auto-created), Issues (GitHub),
  Info (what Mikiedi is + repo link). Reachable from a dedicated top-bar
  action button (book icon) as well as the command palette. New commands:
  Show panel, Undo current page, Redo current page, Apply retention now,
  Open help.
- **Per-tab session ids.** Each SilverBullet tab gets a session id; the
  bridge uses it for the stomp guard. Retention settings ride on ops from
  the library, so the SilverBullet config is the single source of truth.

## 0.2.1 — 2026-11-17

- Removed the `Mikiedi/Settings` page fallback from the SilverBullet library:
  the Workbench Configuration tab is the standard settings surface going
  forward and the only path the library reads. Docs and setup skill updated to
  match. Existing deployments already configured through the Configuration tab
  are unaffected. If an old `Mikiedi/Settings` page is still in the space, it
  can be deleted — nothing reads it anymore.

## 0.2.0 — 2026-11-17

- Bridge op `fetchAll`: read-only export of the whole memory store
  (content, hash, mtime), no journal entry.
- SilverBullet commands: Pull all pages from Cadet (honors
  `mikiedi.pullExclusions`, never overwrites locally-edited pages), Delete
  page from Cadet (CAS-guarded, two confirmations), Resolve conflict
  (keep-cadet / publish-sb).
- Library settings extras: `mikiedi.autoRefresh`, `mikiedi.pullExclusions`;
  rename warning on publish when the frontmatter slug differs from the page
  name.

## 0.1.0 — 2026-11-16

First release.

- Cadet plugin `mikiedi` (TypeScript): single bearer-verified ingress route dispatching ops
  (`status`, `pages`, `page`, `validate`, `publish`, `delete`, `adopt`, `resolve`, `sync`, `refresh`).
- Conflict model per `docs/conflict-model.md`: full-byte SHA-256 CAS against recorded
  baselines, explicit adoption, verbatim conflict preservation, keep-cadet override guard,
  CAS-guarded deletion, per-page pre-image snapshots, append-only JSONL journal.
- Retrieval refresh via the documented `assistant memory v3 rebuild-index` command with an
  honest `pendingRefresh` fallback.
- SilverBullet library (Space Lua): publish (current page + picker), refresh, status page,
  adopt, frontmatter scaffolding, Configuration Manager settings.
- Setup and operations skills for the assistant.
- 25 unit tests over the op engine (`bun test`).
