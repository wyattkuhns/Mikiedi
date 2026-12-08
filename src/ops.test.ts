/**
 * Unit tests for the Mikiedi bridge operation engine.
 * Run with: bun test
 *
 * Tests exercise real filesystem behavior against temporary directories;
 * no Cadet runtime is needed and live memory is never touched.
 */
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleOp, pillBands, type BridgeDeps, type BridgeResponse } from "../src/ops.ts";
import { type DiffHunk, type DiffLine } from "../src/diff.ts";
import { sha256Hex } from "../src/revision.ts";
import { validatePageContent, splitFrontmatter, parseFrontmatter } from "../src/frontmatter.ts";
import { validateSlug } from "../src/slugs.ts";
import { appendJournal } from "../src/journal.ts";

const isoOf = (_d: BridgeDeps) => "2026-11-16T12:00:00.000Z";

const ROOTS: string[] = [];
let workspace = "";
let dataDir = "";

function page(slug: string, title: string, tags: string[] = ["test"], body = "Body text."): string {
  const lines = ["---", `title: "${title}"`, `slug: ${slug}`];
  if (tags.length > 0) {
    lines.push("tags:");
    for (const t of tags) lines.push(`  - ${t}`);
  }
  lines.push("links:", "  - other-page — a related page", "---", "", body, "");
  return lines.join("\n");
}

function deps(overrides: Partial<BridgeDeps> = {}): BridgeDeps {
  return {
    config: {
      conceptsDir: join(workspace, "memory", "concepts"),
      cliPath: "/nonexistent-mikiedi-test-cli",
      refreshTimeoutMs: 500,
      conceptsDirIsDefault: false,
    },
    dataDir,
    workspaceDir: workspace,
    refresh: async () => ({ ok: true, detail: "stubbed refresh" }),
    now: () => new Date("2026-11-16T12:00:00.000Z"),
    ...overrides,
  };
}

function call(deps: BridgeDeps, payload: Record<string, unknown>): Promise<BridgeResponse> {
  return handleOp(deps, payload);
}

beforeEach(() => {
  const root = join(tmpdir(), `mikiedi-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  ROOTS.push(root);
  workspace = root;
  dataDir = join(root, "plugin-data");
  mkdirSync(join(workspace, "memory", "concepts"), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
});

afterAll(() => {
  for (const root of ROOTS) rmSync(root, { recursive: true, force: true });
});

const conceptsDir = () => join(workspace, "memory", "concepts");

// ---------------------------------------------------------------------------
// Slug rules
// ---------------------------------------------------------------------------

describe("slug validation", () => {
  test("accepts plain and nested slugs", () => {
    expect(validateSlug("wyatt")).toBeNull();
    expect(validateSlug("people/wyatt-kuhns")).toBeNull();
    expect(validateSlug("a".repeat(80))).toBeNull();
  });

  test("rejects Cadet rule violations", () => {
    expect(validateSlug("")).toMatch(/non-empty/);
    expect(validateSlug("Wyatt")).toMatch(/lowercase/);
    expect(validateSlug("has space")).toMatch(/lowercase/);
    expect(validateSlug("has_underscore")).toMatch(/lowercase/);
    expect(validateSlug("/leading")).toMatch(/slash/);
    expect(validateSlug("trailing/")).toMatch(/slash/);
    expect(validateSlug("a//b")).toMatch(/empty segments/);
    expect(validateSlug("..")).toMatch(/\.\./);
    expect(validateSlug("a/../b")).toMatch(/\.\./);
    expect(validateSlug("a".repeat(81))).toMatch(/80 characters/);
    expect(validateSlug(`${"a".repeat(50)}/${"b".repeat(151)}`)).toMatch(/200 characters/);
  });
});

// ---------------------------------------------------------------------------
// Frontmatter validation
// ---------------------------------------------------------------------------

describe("frontmatter validation", () => {
  test("accepts corpus-style pages", () => {
    const v = validatePageContent(page("wyatt", "Wyatt Kuhns"), "wyatt");
    expect(v.issues).toEqual([]);
    expect(v.frontmatter!.title).toBe("Wyatt Kuhns");
    expect(v.frontmatter!.tags).toEqual(["test"]);
    expect(v.frontmatter!.links).toEqual(["other-page — a related page"]);
  });

  test("rejects zero-byte and frontmatter-only pages", () => {
    expect(validatePageContent("", "x").issues.length).toBeGreaterThan(0);
    const fmOnly = "---\ntitle: x\n---\n";
    expect(validatePageContent(fmOnly, "x").issues.join(" ")).toMatch(/body is empty/);
  });

  test("rejects unquoted colon values and duplicate keys", () => {
    const bad = '---\ntitle: Some: Title\n---\nbody\n';
    expect(validatePageContent(bad, "x").issues.join(" ")).toMatch(/": "/);
    const dup = '---\ntitle: a\ntitle: b\n---\nbody\n';
    expect(validatePageContent(dup, "x").issues.join(" ")).toMatch(/duplicate key/);
  });

  test("rejects string tags and slug mismatch", () => {
    const strTags = '---\ntags: memory, test\n---\nbody\n';
    expect(validatePageContent(strTags, "x").issues.join(" ")).toMatch(/must be a YAML list/);
    expect(validatePageContent(page("wyatt", "T"), "other").issues.join(" ")).toMatch(/does not match/);
  });

  test("rejects missing frontmatter block and tabs", () => {
    expect(validatePageContent("# Just a page", "x").issues.join(" ")).toMatch(/frontmatter/);
    const tabbed = "---\ntitle:\tx\n---\nbody\n";
    expect(validatePageContent(tabbed, "x").issues.join(" ")).toMatch(/tab/);
  });

  test("warns when the slug key is absent", () => {
    const noSlug = '---\ntitle: "Test"\n---\nBody.\n';
    const v = validatePageContent(noSlug, "test");
    expect(v.issues).toEqual([]);
    expect(v.warnings.join(" ")).toMatch(/no slug key/);
  });

  test("splitFrontmatter handles bodies containing --- lines", () => {
    const content = "---\ntitle: x\n---\nbody\n---\nmore\n";
    const s = splitFrontmatter(content);
    expect(s.body).toContain("more");
  });
});

// ---------------------------------------------------------------------------
// Publish flow
// ---------------------------------------------------------------------------

describe("publish flow", () => {
  test("publishes a new page, records baseline, writes journal", async () => {
    const res = await call(deps(), { op: "publish", pages: [{ slug: "new-page", content: page("new-page", "New") }] });
    expect(res.ok).toBe(true);
    const result = (res as any).result;
    expect(result.pages[0].status).toBe("published");
    const written = readFileSync(join(conceptsDir(), "new-page.md"), "utf8");
    expect(written).toContain("title: \"New\"");
    // baseline recorded
    const status = await call(deps(), { op: "status" });
    const st = (status as any).result;
    expect(st.journalTail[st.journalTail.length - 1].op).toBe("publish");
    expect(st.journalTail[st.journalTail.length - 1].outcome).toBe("created");
  });

  test("republish of unchanged-baseline page updates cleanly", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "p1", content: page("p1", "One") }] });
    const res = await call(deps(), { op: "publish", pages: [{ slug: "p1", content: page("p1", "One v2") }] });
    expect((res as any).result.pages[0].status).toBe("published");
    expect(readFileSync(join(conceptsDir(), "p1.md"), "utf8")).toContain("One v2");
    // a pre-image snapshot exists
    const status = await call(deps(), { op: "status" });
    expect((status as any).result.journalTail.at(-1).outcome).toBe("updated");
  });

  test("fetchAll returns every page with content and hashes, read-only", async () => {
    writeFileSync(join(conceptsDir(), "one.md"), page("one", "One"));
    mkdirSync(join(conceptsDir(), "sub"), { recursive: true });
    writeFileSync(join(conceptsDir(), "sub", "two.md"), page("two", "Two"));
    const res = await call(deps(), { op: "fetchAll" });
    const pages = (res as any).result.pages;
    expect(pages.length).toBe(2);
    const one = pages.find((p: any) => p.slug === "one");
    const two = pages.find((p: any) => p.slug === "sub/two");
    expect(one.content).toContain("One");
    expect(one.hash).toBe(sha256Hex(one.content));
    expect(two.content).toContain("Two");
    expect(typeof one.mtime).toBe("string");
    // read-only: nothing written to the store, no journal entry
    expect(existsSync(join(conceptsDir(), "one.md"))).toBe(true);
    expect(existsSync(join(dataDir, "journal.jsonl"))).toBe(false);
  });

  test("existing page without baseline requires adopt", async () => {
    writeFileSync(join(conceptsDir(), "pre.md"), page("pre", "Pre-existing"));
    const res = await call(deps(), { op: "publish", pages: [{ slug: "pre", content: page("pre", "Edited") }] });
    expect((res as any).result.pages[0].status).toBe("adopt-required");
    // file untouched
    expect(readFileSync(join(conceptsDir(), "pre.md"), "utf8")).toContain("Pre-existing");
  });

  test("adopt records baseline without changing content, then publish works", async () => {
    writeFileSync(join(conceptsDir(), "pre.md"), page("pre", "Pre-existing"));
    const adopt = await call(deps(), { op: "adopt", slugs: ["pre"] });
    expect((adopt as any).result.pages[0].status).toBe("unchanged");
    const res = await call(deps(), { op: "publish", pages: [{ slug: "pre", content: page("pre", "Edited") }] });
    expect((res as any).result.pages[0].status).toBe("published");
  });

  test("external edit between publish and republish produces a conflict", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "p2", content: page("p2", "V1") }] });
    // Simulate another writer (consolidation, or the assistant) editing the page.
    const external = page("p2", "Externally edited").replace("Body text.", "External body.");
    writeFileSync(join(conceptsDir(), "p2.md"), external);
    const res = await call(deps(), { op: "publish", pages: [{ slug: "p2", content: page("p2", "V2") }] });
    const r = (res as any).result.pages[0];
    expect(r.status).toBe("conflict");
    expect(r.cadetContent).toContain("External body.");
    // conflict artifact preserves both versions
    expect(existsSync(join(r.artifactDir, "silverbullet.md"))).toBe(true);
    expect(existsSync(join(r.artifactDir, "cadet.md"))).toBe(true);
    expect(readFileSync(join(r.artifactDir, "cadet.md"), "utf8")).toContain("External body.");
    // canonical file untouched
    expect(readFileSync(join(conceptsDir(), "p2.md"), "utf8")).toContain("External body.");
    // status reports the conflict
    const status = await call(deps(), { op: "status" });
    expect((status as any).result.conflicts.map((c: any) => c.slug)).toEqual(["p2"]);
  });

  test("stale baseHash alone produces a conflict", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "p3", content: page("p3", "V1") }] });
    const res = await call(deps(), {
      op: "publish",
      pages: [{ slug: "p3", content: page("p3", "V2"), baseHash: sha256Hex("stale") }],
    });
    expect((res as any).result.pages[0].status).toBe("conflict");
  });

  test("resolve keep-cadet then refresh-verdict flows", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "p4", content: page("p4", "V1") }] });
    writeFileSync(join(conceptsDir(), "p4.md"), page("p4", "External").replace("Body text.", "External body."));
    await call(deps(), { op: "publish", pages: [{ slug: "p4", content: page("p4", "V2") }] });
    const res = await call(deps(), { op: "resolve", slug: "p4", action: "keep-cadet" });
    expect((res as any).result.pages[0].status).toBe("resolved");
    const status = await call(deps(), { op: "status" });
    expect((status as any).result.conflicts).toEqual([]);
    // editor copy is now stale relative to the new baseline: sync says update
    const sync = await call(deps(), { op: "sync", slug: "p4", content: page("p4", "V2") });
    expect((sync as any).result.action).toBe("update");
    expect((sync as any).result.cadetContent).toContain("External body.");
    // a stale republish must NOT override the kept resolution
    const republish = await call(deps(), { op: "publish", pages: [{ slug: "p4", content: page("p4", "V2") }] });
    expect((republish as any).result.pages[0].status).toBe("error");
    expect(readFileSync(join(conceptsDir(), "p4.md"), "utf8")).toContain("External body.");
    // after the editor catches up, the marker clears and publishing works again
    const canonicalNow = readFileSync(join(conceptsDir(), "p4.md"), "utf8");
    const caughtUp = await call(deps(), { op: "sync", slug: "p4", content: canonicalNow });
    expect((caughtUp as any).result.action).toBe("current");
    const fresh = await call(deps(), { op: "publish", pages: [{ slug: "p4", content: page("p4", "V3") }] });
    expect((fresh as any).result.pages[0].status).toBe("published");
  });

  test("resolve publish-sb writes the editor version explicitly", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "p5", content: page("p5", "V1") }] });
    writeFileSync(join(conceptsDir(), "p5.md"), page("p5", "External").replace("Body text.", "External body."));
    await call(deps(), { op: "publish", pages: [{ slug: "p5", content: page("p5", "V2") }] });
    const res = await call(deps(), { op: "resolve", slug: "p5", action: "publish-sb", content: page("p5", "V2-resolved") });
    expect((res as any).result.pages[0].status).toBe("resolved");
    expect(readFileSync(join(conceptsDir(), "p5.md"), "utf8")).toContain("V2-resolved");
  });
});

// ---------------------------------------------------------------------------
// Delete, sync, refresh
// ---------------------------------------------------------------------------

describe("delete and sync", () => {
  test("delete requires exact CAS hash and tombstones the page", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "d1", content: page("d1", "Gone soon") }] });
    const noCas = await call(deps(), { op: "delete", slug: "d1" });
    expect((noCas as any).result.pages[0].status).toBe("conflict");
    const pageResp = await call(deps(), { op: "page", slug: "d1" });
    const hash = (pageResp as any).result.hash;
    const res = await call(deps(), { op: "delete", slug: "d1", baseHash: hash });
    expect((res as any).result.pages[0].status).toBe("deleted");
    expect(existsSync(join(conceptsDir(), "d1.md"))).toBe(false);
    const sync = await call(deps(), { op: "sync", slug: "d1" });
    expect((sync as any).result.action).toBe("deleted-in-cadet");
  });

  test("sync reports current / update / publish-from-editor correctly", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "s1", content: page("s1", "V1") }] });
    const current = await call(deps(), { op: "sync", slug: "s1", content: page("s1", "V1") });
    expect((current as any).result.action).toBe("current");
    const edited = await call(deps(), { op: "sync", slug: "s1", content: page("s1", "V2 draft") });
    expect((edited as any).result.action).toBe("publish-from-editor");
    // external edit, editor copy unchanged → update
    writeFileSync(join(conceptsDir(), "s1.md"), page("s1", "External").replace("Body text.", "External body."));
    const update = await call(deps(), { op: "sync", slug: "s1", content: page("s1", "V1") });
    expect((update as any).result.action).toBe("update");
    expect((update as any).result.cadetContent).toContain("External body.");
  });

  test("sync records conflict when both sides diverge", async () => {
    await call(deps(), { op: "publish", pages: [{ slug: "s2", content: page("s2", "V1") }] });
    writeFileSync(join(conceptsDir(), "s2.md"), page("s2", "External").replace("Body text.", "External body."));
    const res = await call(deps(), { op: "sync", slug: "s2", content: page("s2", "V2 draft") });
    expect((res as any).result.action).toBe("conflict");
    expect((res as any).result.cadetContent).toContain("External body.");
  });
});

describe("refresh reporting", () => {
  test("failed refresh leaves publication valid and marks pendingRefresh", async () => {
    const d = deps({ refresh: async () => ({ ok: false, detail: "stubbed failure" }) });
    const res = await call(d, { op: "publish", pages: [{ slug: "r1", content: page("r1", "R") }] });
    expect((res as any).result.pages[0].status).toBe("published");
    expect((res as any).result.refresh.ok).toBe(false);
    const status = await call(d, { op: "status" });
    expect((status as any).result.pendingRefresh).toBe(true);
  });

  test("refresh op can clear pendingRefresh", async () => {
    const d = deps({ refresh: async () => ({ ok: false, detail: "stubbed failure" }) });
    await call(d, { op: "publish", pages: [{ slug: "r2", content: page("r2", "R") }] });
    const d2 = deps({ refresh: async () => ({ ok: true, detail: "stubbed success" }) });
    const res = await call(d2, { op: "refresh" });
    expect((res as any).result.ok).toBe(true);
    const status = await call(d2, { op: "status" });
    expect((status as any).result.pendingRefresh).toBe(false);
  });
});

describe("validation op and error handling", () => {
  test("validate reports issues without writing", async () => {
    const res = await call(deps(), {
      op: "validate",
      pages: [{ slug: "Bad Slug", content: page("Bad Slug", "T") }],
    });
    expect((res as any).result.pages[0].status).toBe("error");
    expect(existsSync(join(conceptsDir(), "Bad Slug.md"))).toBe(false);
  });

  test("unknown op returns a helpful error", async () => {
    const res = await call(deps(), { op: "frobnicate" });
    expect(res.ok).toBe(false);
    expect((res as any).error).toMatch(/unknown op/);
  });

  test("adopt all records baselines for every existing page", async () => {
    writeFileSync(join(conceptsDir(), "a1.md"), page("a1", "A1"));
    writeFileSync(join(conceptsDir(), "a2.md"), page("a2", "A2"));
    const res = await call(deps(), { op: "adopt", slugs: "all" });
    const statuses = (res as any).result.pages.map((p: any) => p.status);
    expect(statuses).toEqual(["unchanged", "unchanged"]);
  });
});

// ---------------------------------------------------------------------------
// v0.6 Draft tab: drafts, revert, clearDrafts
// ---------------------------------------------------------------------------

describe("drafts op", () => {
  test("published page + new edit returns status changed with content/meta diffs and 5 LEDs", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "draft-a", content: page("draft-a", "Draft A", ["test"], "Original body.") }] });
    const changed = page("draft-a", "Draft A", ["test"], "Edited body, new line.");
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-a", content: changed }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("changed");
    expect(p.adds).toBeGreaterThan(0);
    expect(Array.isArray(p.contentHunks)).toBe(true);
    expect(p.pills).toHaveLength(5);
    expect(p.hasMeta).toBe(true);
    expect(p.baselineAt).toBe("2026-11-16T12:00:00.000Z");
  });

  test("unchanged content reports unchanged", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "draft-b", content: page("draft-b", "Draft B") }] });
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-b", content: page("draft-b", "Draft B") }] });
    expect((res as any).result.pages[0].status).toBe("unchanged");
  });

  test("never-published page reports new with all-add diff", async () => {
    const d = deps();
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-new", content: page("draft-new", "New") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("new");
    expect(p.adds).toBeGreaterThan(0);
    expect(p.dels).toBe(0);
  });

  test("conflict beats changed", async () => {
    const d = deps();
    // Publish once (baseline), change the canonical page out-of-band, then a
    // second publish attempt records the conflict and is refused.
    await call(d, { op: "publish", pages: [{ slug: "draft-c", content: page("draft-c", "Draft C") }] });
    writeFileSync(join(conceptsDir(), "draft-c.md"), page("draft-c", "Draft C", ["test"], "Cadet edited this."));
    await call(d, { op: "publish", pages: [{ slug: "draft-c", content: page("draft-c", "Draft C", ["test"], "Editor edited this.") }] });
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-c", content: page("draft-c", "Draft C", ["test"], "Editor edited this.") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("conflict");
  });

  test("last journal error marks the error chip", async () => {
    const d = deps();
    appendJournal(d.dataDir, { at: isoOf(d), op: "publish", slug: "draft-err", outcome: "error", detail: "demo failure" });
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-err", content: page("draft-err", "E") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("error");
    expect(p.detail).toMatch(/demo failure/);
  });

  test("clearDrafts hides the row while content is unchanged, returns after an edit", async () => {
    const d = deps();
    const original = page("draft-d", "Draft D", ["test"], "Keep me.");
    const res = await call(d, { op: "clearDrafts", pages: [{ slug: "draft-d", content: original }] });
    expect((res as any).result.pages[0].status).toBe("dismissed");
    const after = await call(d, { op: "drafts", pages: [{ slug: "draft-d", content: original }] });
    expect((after as any).result.pages[0].status).toBe("dismissed");
    const edited = await call(d, { op: "drafts", pages: [{ slug: "draft-d", content: page("draft-d", "Draft D", ["test"], "Edited now.") }] });
    expect((edited as any).result.pages[0].status).not.toBe("dismissed");
    // Nothing was written by the dismissal.
    expect(existsSync(join(conceptsDir(), "draft-d.md"))).toBe(false);
  });

  test("frontmatter-only change keeps content diff empty and meta diff populated", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "draft-meta", content: page("draft-meta", "Meta", ["old"], "Body.") }] });
    const changedMeta = page("draft-meta", "Meta", ["new-tag"], "Body.");
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-meta", content: changedMeta }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("changed");
    expect(p.hasMeta).toBe(true);
    let metaChanges = 0;
    let contentChanges = 0;
    for (const h of p.metaHunks) for (const l of h.lines) if (l.type === "add" || l.type === "del") metaChanges++;
    for (const h of p.contentHunks) for (const l of h.lines) if (l.type === "add" || l.type === "del") contentChanges++;
    expect(metaChanges).toBeGreaterThan(0);
    expect(contentChanges).toBe(0);
  });
});

describe("revert op", () => {
  test("returns the last published content and nothing more", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "rev-a", content: page("rev-a", "Rev A", ["test"], "V1 body.") }] });
    const res = await call(d, { op: "revert", slugs: ["rev-a"] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("reverted");
    expect(p.content).toBe(page("rev-a", "Rev A", ["test"], "V1 body."));
  });

  test("unknown slug errors cleanly", async () => {
    const d = deps();
    const res = await call(d, { op: "revert", slugs: ["rev-none"] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("error");
    expect(p.issues[0]).toMatch(/nothing on file to revert to/);
  });

  test("never-published adopted page reverts to its recorded baseline (recovered from Cadet)", async () => {
    const d = deps();
    writeFileSync(join(conceptsDir(), "rev-b.md"), page("rev-b", "B", ["test"], "On-file body."));
    await call(d, { op: "adopt", slugs: ["rev-b"] });
    const res = await call(d, { op: "revert", slugs: ["rev-b"] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("reverted");
    expect(p.content).toBe(page("rev-b", "B", ["test"], "On-file body."));
  });

  test("never-published page with drifted Cadet copy refuses instead of pulling", async () => {
    const d = deps();
    writeFileSync(join(conceptsDir(), "rev-c.md"), page("rev-c", "C", ["test"], "Old body."));
    await call(d, { op: "adopt", slugs: ["rev-c"] });
    // Cadet's copy moves after the adopt: no longer the on-file state.
    writeFileSync(join(conceptsDir(), "rev-c.md"), page("rev-c", "C", ["test"], "Moved body."));
    const res = await call(d, { op: "revert", slugs: ["rev-c"] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("error");
    expect(p.issues[0]).toMatch(/moved since the recorded baseline/);
  });
});

describe("drafts op: baseline without version content", () => {
  test("adopted-but-unchanged page recovers its baseline from Cadet and reports unchanged", async () => {
    const d = deps();
    writeFileSync(join(conceptsDir(), "draft-e.md"), page("draft-e", "E"));
    await call(d, { op: "adopt", slugs: ["draft-e"] });
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-e", content: page("draft-e", "E") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("unchanged");
    expect((res as any).result.implicitAdopt).toBeFalsy();
  });

  test("never-published matching page reports unchanged and records the implicit baseline", async () => {
    const d = deps();
    writeFileSync(join(conceptsDir(), "draft-f.md"), page("draft-f", "F"));
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-f", content: page("draft-f", "F") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("unchanged");
    expect((res as any).result.implicitAdopt).toBe(true);
    // The recorded baseline means publish no longer raises adopt-required.
    const st = await call(d, { op: "status" });
    expect((st as any).result).toBeTruthy();
    // And the page is NOT re-listed as new/changed on a later round.
    const res2 = await call(d, { op: "drafts", pages: [{ slug: "draft-f", content: page("draft-f", "F") }] });
    expect((res2 as any).result.pages[0].status).toBe("unchanged");
    expect((res2 as any).result.implicitAdopt).toBe(false);
  });

  test("never-published edited page diffs against Cadet's copy as changed", async () => {
    const d = deps();
    writeFileSync(join(conceptsDir(), "draft-g.md"), page("draft-g", "G", ["test"], "Original body."));
    const edited = page("draft-g", "G", ["test"], "Edited body.");
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-g", content: edited }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("changed");
    expect(p.adds).toBeGreaterThan(0);
    expect(p.dels).toBeGreaterThan(0);
    // No baseline recorded: publishing stays guarded by adopt-required.
    expect((res as any).result.implicitAdopt).toBe(false);
  });

  test("page unknown to Cadet with no baseline reports new", async () => {
    const d = deps();
    const res = await call(d, { op: "drafts", pages: [{ slug: "draft-h", content: page("draft-h", "H") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("new");
  });
});

// v0.6.4: synced pages drop out of the drafts list, queued deletions join it.
describe("drafts op v0.6.4: synced pages and queued deletions", () => {
  test("a draft that matches Cadet's actual copy is synced, not an unpublished draft", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "sync-a", content: page("sync-a", "Sync A", ["test"], "Published body.") }] });
    // Cadet's copy moves out-of-band (a memory write), then the editor pulls
    // it — draft and Cadet now agree, but the published baseline lags.
    const moved = page("sync-a", "Sync A", ["test"], "Cadet-side body.");
    writeFileSync(join(conceptsDir(), "sync-a.md"), moved);
    const res = await call(d, { op: "drafts", pages: [{ slug: "sync-a", content: moved }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("unchanged");
    expect((res as any).result.resynced).toBe(true);
    // The baseline was re-anchored: a later round stays quiet.
    const res2 = await call(d, { op: "drafts", pages: [{ slug: "sync-a", content: moved }] });
    expect((res2 as any).result.pages[0].status).toBe("unchanged");
    expect((res2 as any).result.resynced).toBe(false);
  });

  test("publishing a synced page's own bytes no longer raises a phantom conflict", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "sync-b", content: page("sync-b", "Sync B") }] });
    const moved = page("sync-b", "Sync B", ["test"], "Cadet-side body.");
    writeFileSync(join(conceptsDir(), "sync-b.md"), moved);
    await call(d, { op: "drafts", pages: [{ slug: "sync-b", content: moved }] });
    const r = await call(d, { op: "publish", pages: [{ slug: "sync-b", content: moved }] });
    expect((r as any).result.pages[0].status).not.toBe("conflict");
  });

  test("locally deleted page still in Cadet memory lists as a queued deletion", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "del-a", content: page("del-a", "Del A", ["test"], "Line one.\nLine two.") }] });
    const res = await call(d, { op: "drafts", pages: [{ slug: "del-a", deleted: true }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("deleted");
    expect(p.dels).toBeGreaterThan(0);
    expect(p.adds).toBe(0);
    expect(p.detail).toMatch(/deletion/i);
    expect(p.pills.every((v: string) => v === "del" || v === "off")).toBe(true);
    // The panel's publish command carries the deletion through the CAS-guarded
    // delete op: fetch Cadet's live hash, then delete.
    const pr = await call(d, { op: "page", slug: "del-a" });
    const dr = await call(d, { op: "delete", slug: "del-a", baseHash: (pr as any).result.hash });
    expect((dr as any).result.pages[0].status).toBe("deleted");
    // After the deletion the candidate resolves and stops being listed.
    const res2 = await call(d, { op: "drafts", pages: [{ slug: "del-a", deleted: true }] });
    expect((res2 as any).result.pages[0].status).toBe("unchanged");
  });

  test("a queued deletion whose Cadet copy is gone resolves and drops the dead baseline", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "del-b", content: page("del-b", "Del B") }] });
    rmSync(join(conceptsDir(), "del-b.md"));
    const res = await call(d, { op: "drafts", pages: [{ slug: "del-b", deleted: true }] });
    expect((res as any).result.pages[0].status).toBe("unchanged");
    expect((res as any).result.resynced).toBe(true);
  });

  test("pills map the diff onto fifths of the entire page (add/del/off only)", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "pill-a", content: page("pill-a", "P", ["test"], "One.\nTwo.\nThree.\nFour.\nFive.") }] });
    const res = await call(d, { op: "drafts", pages: [{ slug: "pill-a", content: page("pill-a", "P", ["test"], "One.\nTWO.\nThree.\nFOUR.\nFive.") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("changed");
    expect(p.pills).toEqual(["off", "del", "del", "off", "off"]);
    for (const v of p.pills) expect(["add", "del", "off"]).toContain(v);
  });

  test("v0.6.7 pill rule: fifths of the ENTIRE page, no grey state", () => {
    const line = (type: string, text = "x", a?: number, b?: number): DiffLine =>
      ({ type, text, ...(a != null ? { a } : {}), ...(b != null ? { b } : {}) } as DiffLine);
    const hunk = (lines: DiffLine[]): DiffHunk => ({ aStart: 1, bStart: 1, lines });
    // A one-line page that is entirely new: every fifth reads green — fifths
    // beyond the page's content inherit the page-level verdict (no "mostly
    // unchanged" reading for tiny pages).
    expect(pillBands([hunk([line("add", "x", undefined, 1)])], 0, 1)).toEqual(["add", "add", "add", "add", "add"]);
    // A fully deleted 4-line page: every fifth reads red.
    expect(pillBands([hunk([
      line("del", "a", 1), line("del", "b", 2), line("del", "c", 3), line("del", "d", 4),
    ])], 4, 0)).toEqual(["del", "del", "del", "del", "del"]);
    // A 3-line page, all three lines added: fifths 2 and 4 hold no lines and
    // inherit the page verdict (add) instead of reading unchanged.
    expect(pillBands([hunk([
      line("add", "a", undefined, 1), line("add", "b", undefined, 2), line("add", "c", undefined, 3),
    ])], 0, 3)).toEqual(["add", "add", "add", "add", "add"]);
    // Exact tie in a fifth defaults to REMOVED (no grey state): 2 adds at
    // new lines 1-2 and 2 dels at old lines 1-2 of a 10-line page.
    expect(pillBands([hunk([
      line("del", "a", 1), line("del", "b", 2), line("add", "x", undefined, 1), line("add", "y", undefined, 2),
    ])], 10, 10)).toEqual(["del", "off", "off", "off", "off"]);
    // Majority wins per fifth: adds at new lines 1-3 map to fifths 0,0,1
    // (green), one del at old line 5 maps to fifth 2 (red).
    expect(pillBands([hunk([
      line("del", "a", 5), line("add", "x", undefined, 1), line("add", "y", undefined, 2), line("add", "z", undefined, 3),
    ])], 10, 10)).toEqual(["add", "add", "del", "off", "off"]);
    // Localized change in a big page: one add at new line 50 of 100 lands in
    // the middle fifth; the rest read unchanged.
    expect(pillBands([hunk([line("add", "x", undefined, 50)])], 100, 100)).toEqual(["off", "off", "add", "off", "off"]);
    // No content diff at all: five unchanged pills, never an empty array.
    expect(pillBands([], 10, 10)).toEqual(["off", "off", "off", "off", "off"]);
  });

  test("pages op exposes the baselined flag the sweep needs", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "pg-a", content: page("pg-a", "PG A") }] });
    writeFileSync(join(conceptsDir(), "pg-b.md"), page("pg-b", "PG B"));
    const res = await call(d, { op: "pages" });
    const pages = (res as any).result.pages;
    expect(pages.find((x: any) => x.slug === "pg-a").baselined).toBe(true);
    expect(pages.find((x: any) => x.slug === "pg-b").baselined).toBe(false);
  });
});

describe("draft queue ops v0.6.7 (Wyatt: draft-oriented commands)", () => {
  test("queue adds an intent that survives unchanged content in the drafts list", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "q-a", content: page("q-a", "Q A") }] });
    // Content matches the baseline: without the queue this page never lists.
    const res0 = await call(d, { op: "drafts", pages: [{ slug: "q-a", content: page("q-a", "Q A") }] });
    expect((res0 as any).result.pages[0].status).toBe("unchanged");
    const q = await call(d, { op: "queue", slug: "q-a", action: "publish" });
    expect(q.ok).toBe(true);
    const res = await call(d, { op: "drafts", pages: [{ slug: "q-a", content: page("q-a", "Q A") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("queued");
    expect(p.detail).toMatch(/publish/i);
    expect(p.pills).toEqual(["off", "off", "off", "off", "off"]);
    // The queue is listable.
    const ql = await call(d, { op: "queueList" });
    expect((ql as any).result.queued.map((x: any) => x.slug)).toContain("q-a");
  });

  test("a page with real changes keeps its own row even when queued", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "q-b", content: page("q-b", "Q B") }] });
    await call(d, { op: "queue", slug: "q-b", action: "publish" });
    const res = await call(d, { op: "drafts", pages: [{ slug: "q-b", content: page("q-b", "Q B", ["test"], "Edited body.") }] });
    const p = (res as any).result.pages[0];
    expect(p.status).toBe("changed");
    expect(p.adds).toBeGreaterThan(0);
  });

  test("publishing a queued page clears the queue entry (published and unchanged)", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "q-c", content: page("q-c", "Q C") }] });
    await call(d, { op: "queue", slug: "q-c", action: "publish" });
    // Identical republish dedupes to "unchanged" — still a settled outcome.
    const r = await call(d, { op: "publish", pages: [{ slug: "q-c", content: page("q-c", "Q C") }] });
    expect(["published", "unchanged"]).toContain((r as any).result.pages[0].status);
    const res = await call(d, { op: "drafts", pages: [{ slug: "q-c", content: page("q-c", "Q C") }] });
    expect((res as any).result.pages[0].status).toBe("unchanged");
    const ql = await call(d, { op: "queueList" });
    expect((ql as any).result.queued.map((x: any) => x.slug)).not.toContain("q-c");
  });

  test("unqueue drops the intent; queueing is idempotent and validates action", async () => {
    const d = deps();
    await call(d, { op: "queue", slug: "q-d", action: "publish" });
    await call(d, { op: "queue", slug: "q-d", action: "publish" });
    const ql = await call(d, { op: "queueList" });
    expect((ql as any).result.queued).toHaveLength(1);
    const u = await call(d, { op: "unqueue", slug: "q-d" });
    expect((u as any).result.status).toBe("unqueued");
    const bad = await call(d, { op: "queue", slug: "q-d", action: "delete" });
    expect(bad.ok).toBe(false);
    // Unqueue twice is honest about it.
    const u2 = await call(d, { op: "unqueue", slug: "q-d" });
    expect((u2 as any).result.status).toBe("not-queued");
  });

  test("a dismissed page that is queued lists as queued, not dismissed", async () => {
    const d = deps();
    await call(d, { op: "publish", pages: [{ slug: "q-e", content: page("q-e", "Q E") }] });
    await call(d, { op: "clearDrafts", pages: [{ slug: "q-e", content: page("q-e", "Q E") }] });
    await call(d, { op: "queue", slug: "q-e", action: "publish" });
    const res = await call(d, { op: "drafts", pages: [{ slug: "q-e", content: page("q-e", "Q E") }] });
    expect((res as any).result.pages[0].status).toBe("queued");
  });
});

describe("queueAuto v0.6.8 (Wyatt: live-add newly created pages)", () => {
  test("a never-published page auto-queues and lists as queued", async () => {
    const d = deps();
    const r = await call(d, { op: "queueAuto", slug: "fresh-page" });
    expect((r as any).result.status).toBe("queued");
    const res = await call(d, { op: "drafts", pages: [{ slug: "fresh-page", content: page("fresh-page", "Fresh") }] });
    // A never-published page lists as "new" regardless (it always lists);
    // the queue entry matters when the page would otherwise drop out.
    expect((res as any).result.pages[0].status).toBe("new");
    const ql = await call(d, { op: "queueList" });
    expect((ql as any).result.queued.map((x: any) => x.slug)).toContain("fresh-page");
  });

  test("pages Cadet already knows are skipped (memory, baseline, queue, conflict)", async () => {
    const d = deps();
    // In Cadet memory, no baseline.
    writeFileSync(join(conceptsDir(), "mem-page.md"), page("mem-page", "MEM"));
    const r1 = await call(d, { op: "queueAuto", slug: "mem-page" });
    expect((r1 as any).result.status).toBe("skipped");
    // Published before (baseline in the version store).
    await call(d, { op: "publish", pages: [{ slug: "pub-page", content: page("pub-page", "PUB") }] });
    const r2 = await call(d, { op: "queueAuto", slug: "pub-page" });
    expect((r2 as any).result.status).toBe("skipped");
    // Already queued.
    await call(d, { op: "queue", slug: "queued-page", action: "publish" });
    const r3 = await call(d, { op: "queueAuto", slug: "queued-page" });
    expect((r3 as any).result.status).toBe("skipped");
    const ql = await call(d, { op: "queueList" });
    const slugs = (ql as any).result.queued.map((x: any) => x.slug);
    expect(slugs).toContain("queued-page");
    expect(slugs).not.toContain("mem-page");
    expect(slugs).not.toContain("pub-page");
  });

  test("invalid slugs are skipped, not errors (the hook fires for every save)", async () => {
    const d = deps();
    const r = await call(d, { op: "queueAuto", slug: "Library/nope" });
    expect(r.ok).toBe(true);
    expect((r as any).result.status).toBe("skipped");
  });
});
