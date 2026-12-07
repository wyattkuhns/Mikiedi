/**
 * Durable bridge state, held in the plugin's private data directory
 * (survives plugin upgrades; exported before uninstall per Cadet lifecycle).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Baseline {
  /** Full-byte SHA-256 of the canonical page at the time the baseline was recorded. */
  hash: string;
  at: string;
}

export interface ConflictRecord {
  at: string;
  sbHash: string | null;
  cadetHash: string | null;
  artifactDir: string;
}

export interface DeletionRecord {
  at: string;
  hash: string;
}

export interface BridgeState {
  version: 1;
  baselines: Record<string, Baseline>;
  conflicts: Record<string, ConflictRecord>;
  deleted: Record<string, DeletionRecord>;
  /**
   * Pages whose conflict was resolved as "keep-cadet". While set, a stale
   * editor copy cannot republish over the kept version: the editor must
   * refresh first (sync returns "update" until it matches, which clears
   * the marker). This keeps every override explicit against the displayed
   * current revision.
   */
  resolvedKeep: Record<string, { at: string; hash: string }>;
  lastRefresh: { at: string; ok: boolean; detail: string } | null;
  pendingRefresh: boolean;
  /**
   * v0.3 multi-session guard: the most recent publish per slug, with the
   * editor session id that made it. A publish from a DIFFERENT session
   * inside the stomp window returns a "stale-editor" advisory (nothing is
   * written) so two open SB tabs warn instead of silently stomping.
   */
  recentPublishes: Record<string, { at: string; hash: string; sessionId: string }>;
  /**
   * v0.3 undo/redo stacks, per slug, git semantics: states are {hash, ts, op}
   * snapshots (hash null = the page was deleted at that point). Every state
   * change pushes the previous state onto undoStacks and clears redoStacks.
   */
  undoStacks: Record<string, Array<{ hash: string | null; ts: string; op: string }>>;
  redoStacks: Record<string, Array<{ hash: string | null; ts: string; op: string }>>;
  /**
   * v0.6 Draft tab: pages the user cleared from the Changes list. Keyed by
   * slug, holding the SHA-256 of the local content AT DISMISSAL TIME. The
   * drafts op filters a page out while its local content still hashes to the
   * stored value; the moment the user edits the page again the hashes part
   * ways and the draft reappears. Nothing is published, adopted or written
   * by a dismissal — it only hides the row.
   */
  dismissedDrafts: Record<string, { at: string; hash: string }>;
  /**
   * v0.6.7 draft queue (Wyatt's round): pages the user explicitly added to
   * the draft workflow ("add page to draft"). Keyed by slug. A queued page
   * always shows in the Changes list — even when its content matches the
   * baseline — and any publish outcome for it (published or unchanged)
   * clears the entry. Deletion queuing needs no entry here: deleting the
   * SilverBullet copy feeds the existing queued-deletion machinery.
   */
  queued: Record<string, { at: string }>;
}

export function emptyState(): BridgeState {
  return {
    version: 1,
    baselines: {},
    conflicts: {},
    deleted: {},
    resolvedKeep: {},
    lastRefresh: null,
    pendingRefresh: false,
    recentPublishes: {},
    undoStacks: {},
    redoStacks: {},
    dismissedDrafts: {},
    queued: {},
  };
}

export function loadState(dataDir: string): BridgeState {
  const path = join(dataDir, "state.json");
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (parsed && parsed.version === 1) {
      return {
        version: 1,
        baselines: parsed.baselines ?? {},
        conflicts: parsed.conflicts ?? {},
        deleted: parsed.deleted ?? {},
        resolvedKeep: parsed.resolvedKeep ?? {},
        lastRefresh: parsed.lastRefresh ?? null,
        pendingRefresh: Boolean(parsed.pendingRefresh),
        recentPublishes: parsed.recentPublishes ?? {},
        undoStacks: parsed.undoStacks ?? {},
        redoStacks: parsed.redoStacks ?? {},
        dismissedDrafts: parsed.dismissedDrafts ?? {},
        queued: parsed.queued ?? {},
      };
    }
  } catch {
    // Missing or unreadable state: start fresh. Snapshots and the journal
    // still exist, so nothing is lost that the recovery procedure needs.
  }
  return emptyState();
}

export function saveState(dataDir: string, state: BridgeState): void {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "state.json");
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  renameSync(tmp, path);
}

export function ensureDataDir(dataDir: string): void {
  if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
}
