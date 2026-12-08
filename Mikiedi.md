---
name: Library/wyattkuhns/Mikiedi
tags:
  - meta/library
description: Mikiedi (Memory Wiki Editor) — publish, sync, and manage Cadet memory pages from SilverBullet
---

Mikiedi connects this SilverBullet space to a Cadet assistant's memory store through the Mikiedi bridge plugin (installed on the Cadet side). Pages published from here are validated, revision-guarded (CAS), snapshotted, and journaled before they reach Cadet memory; conflicts are preserved, never auto-resolved.

**Settings** live in the panel's **Settings** screen (gear icon): bridge URL and token, pull exclusions, auto-refresh, and the retention policies. They are saved to `Library/Config` via `config.persist` and survive reloads. The bridge token is write-only and is never displayed back.

Commands (command palette):

| Command | What it does |
| --- | --- |
| `Mikiedi: Pull all pages from Cadet` | Fetch the whole memory store into this space (real slugs); local edits are never overwritten |
| `Mikiedi: Add current page to draft` | Stage this page for the next Publish (draft queue; publish from the panel) |
| `Mikiedi: Add page to draft…` | Pick a page to stage for the next Publish |
| `Mikiedi: Refresh from Cadet` | Pull the canonical version of this page, with conflict safety |
| `Mikiedi: Queue current page for deletion` | Queue this page for deletion: the SilverBullet copy goes now, the Cadet deletion carries on the next Publish (CAS-guarded) |
| `Mikiedi: Resolve conflict` | Keep Cadet's version or publish this space's version for a recorded conflict |
| `Mikiedi: Show panel` | The sidebar panel: Draft + History + Conflicts tabs, draft publishing/reverting, version history with diffs, undo/redo, Settings / Help / Changelog screens, dock switcher (left / right sidebar), live sync indicator — also a top-bar button (M) that toggles the panel open and closed |
| `Mikiedi: Toggle demo data` | TEMPORARY (v0.5.2): fills the panel with fake log rows, conflicts, versions, diffs and a release so every layout and notification dot can be reviewed without bridge traffic |
| `Mikiedi: Undo current page` | Step the Cadet copy of this page back to its previous state |
| `Mikiedi: Redo current page` | Step the Cadet copy forward again (after an undo) |
| `Mikiedi: Apply retention now` | Prune the Cadet-side log and version history per the configured retention |
| `Mikiedi: Open help` | Open (or create) the Mikiedi/Help page |
| `Mikiedi: Status` | Write a `Mikiedi/Status` page: sync state, conflicts, refresh state |
| `Mikiedi: Adopt Cadet state` | Record baselines for pages that already exist in Cadet memory |

Retention (how long the Cadet side keeps the operation log vs full page versions — seconds/minutes/hours/days/years, or forever/never) is configured in the panel's Settings screen. See `Mikiedi: Open help` for the full guide.

Library pages (`Library/…`), the `CONFIG` page, and other `Mikiedi/…` pages are never published.

```space-lua
-- priority: 40
-- Mikiedi — Memory Wiki Editor. Publishes SilverBullet pages into Cadet
-- memory through the bridge plugin's ingress route. See the repo README
-- for the full conflict model and recovery guide.

-- v0.5: Mikiedi settings moved into the panel's Settings screen. Values persist
-- through config.persist into Library/Config's managed block (same store the
-- Workbench Configuration tab wrote to). No config.define here, so the Workbench
-- Configuration tab no longer lists a Mikiedi category.

-- Top-bar action button so the panel is one click away, next to the
-- standard SilverBullet menu buttons (falls back to raw config injection
-- on builds without the Std actionButton API).
pcall(function()
  local spec = {
    icon = "book-open",
    description = "Mikiedi panel — log, versions, diffs, undo/redo",
    command = "Mikiedi: Show panel",
    priority = 1.5,
    dropdown = false,
  }
  if type(actionButton) == "table" and type(actionButton.define) == "function" then
    actionButton.define(spec)
  else
    local btns = config.get("actionButtons", {})
    table.insert(btns, spec)
  end
end)

local mikiedi = {}

-- Per-tab session id: each browser tab evaluates this library separately, so
-- two tabs produce two distinct sessions. The bridge uses it for the
-- multi-tab stomp guard (a publish from another session inside the window
-- is refused with a "refresh first" advisory instead of overwriting).
local MIKIEDI_SESSION = os.date("!%Y%m%dT%H%M%SZ") .. "-" .. tostring(math.random(100000, 999999))
mikiedi.session = MIKIEDI_SESSION

mikiedi.retention_unit_spec = function(amount, unit)
  if unit == "forever" or unit == "never" then return unit end
  local letters = { seconds = "s", minutes = "m", hours = "h", days = "d", years = "y" }
  local n = tonumber(amount)
  if n == nil or n <= 0 then n = 30 end
  return string.format("%g%s", n, letters[unit] or "d")
end

-- Retention payload for state-changing ops, composed from the config fields.
mikiedi.retention = function()
  local ok1, la = pcall(config.get, "mikiedi.logRetentionAmount", "30")
  local ok2, lu = pcall(config.get, "mikiedi.logRetentionUnit", "days")
  local ok3, va = pcall(config.get, "mikiedi.versionRetentionAmount", "90")
  local ok4, vu = pcall(config.get, "mikiedi.versionRetentionUnit", "forever")
  return {
    log = mikiedi.retention_unit_spec(ok1 and la or "30", ok2 and lu or "days"),
    versions = mikiedi.retention_unit_spec(ok3 and va or "90", ok4 and vu or "forever"),
  }
end

mikiedi.main_slug = function(payload)
  if type(payload.slug) == "string" and payload.slug ~= "" then return payload.slug end
  if type(payload.pages) == "table" and type(payload.pages[1]) == "table" then
    return tostring(payload.pages[1].slug or "")
  end
  return ""
end

-- Persistent operation log page (Mikiedi/Log), newest last, capped at 200
-- rows. The Cadet-side journal remains the authoritative log; this page is
-- the in-space view the panel and readers use. Never published (Mikiedi/*).
mikiedi.append_log = function(op, slug, outcome, detail)
  local name = "Mikiedi/Log"
  local rows = {}
  local ok, existing = pcall(space.readPage, name)
  if ok and type(existing) == "string" then
    for line in existing:gmatch("[^\n]+") do
      if line:sub(1, 2) == "| " and not line:match("^| Timestamp") and not line:match("^| %-%-%-") then
        table.insert(rows, line)
      end
    end
  end
  local stamp = os.date("!%Y-%m-%dT%H:%M:%SZ")
  local det = tostring(detail or ""):gsub("|", "/"):gsub("[\r\n]+", " ")
  if #det > 160 then det = det:sub(1, 157) .. "..." end
  table.insert(rows, "| " .. stamp .. " | " .. tostring(op or "?") .. " | " .. tostring(slug or "") .. " | " .. tostring(outcome or "?") .. " | " .. det .. " |")
  while #rows > 200 do table.remove(rows, 1) end
  local body = {
    "# Mikiedi log",
    "",
    "Recent bridge operations from this space, newest last. Maintained automatically; not published to Cadet.",
    "",
    "| Timestamp | Op | Slug | Outcome | Detail |",
    "| --- | --- | --- | --- | --- |",
  }
  for _, r in ipairs(rows) do table.insert(body, r) end
  space.writePage(name, table.concat(body, "\n"))
end

mikiedi.is_excluded = function(name)
  return name:match("^Library/") ~= nil
    or name:match("^Mikiedi/") ~= nil
    or name == "Mikiedi"
    or name == "CONFIG"
end

-- v0.6.8 (Wyatt): user-choosable namespace prefix. When set, this space's
-- Mikiedi pages live under "<prefix>/<name>" (SB folders — "Cadet/wyatt"),
-- while the bridge keeps seeing the BARE slug "wyatt", so Cadet memory,
-- baselines and the queue are untouched by the prefix. Empty/unset = the
-- old bare-name behavior. mikiedi.prefix() returns the trimmed prefix with
-- trailing slashes stripped, or nil when disabled.
mikiedi.prefix = function()
  local ok, v = pcall(config.get, "mikiedi.prefix", "")
  if not ok or type(v) ~= "string" then return nil end
  v = v:gsub("%s+", ""):gsub("/+$", "")
  if v == "" then return nil end
  return v
end

-- SB page name -> bridge slug. nil = not a Mikiedi page in this space.
mikiedi.page_slug = function(name)
  if type(name) ~= "string" or name == "" then return nil end
  local p = mikiedi.prefix()
  if p then
    if name:sub(1, #p + 1) ~= p .. "/" then return nil end
    local s = name:sub(#p + 2)
    if s == "" or mikiedi.is_excluded(s) then return nil end
    return s
  end
  if mikiedi.is_excluded(name) then return nil end
  return name
end

-- Bridge slug -> SB page name (the inverse mapping, for writes).
mikiedi.slug_page = function(slug)
  local p = mikiedi.prefix()
  if p then return p .. "/" .. slug end
  return slug
end

-- v0.6.8 (Wyatt): LIVE-ADD newly created pages to the draft queue. The
-- client fires "page:saved" on every save; a page that is (a) a Mikiedi
-- page under the current mapping and (b) has ANY non-whitespace content is
-- auto-queued via the bridge's queueAuto op, which only queues pages Cadet
-- does not know yet (never published, no baseline, not in memory) — so
-- ordinary saves of existing pages never queue anything.
mikiedi.on_page_saved = function(name)
  if type(name) ~= "string" or name == "" then return end
  local slug = mikiedi.page_slug(name)
  if slug == nil then return end
  local okR, text = pcall(space.readPage, name)
  if not okR or type(text) ~= "string" then return end
  if text:find("%S") == nil then return end -- empty page: not queued yet
  pcall(mikiedi.call, { op = "queueAuto", slug = slug })
end

-- Registered on the wildcard key "page:*" (config event-listener keys
-- pattern-match against the event name) and filtered to page:saved inside —
-- a wildcard key avoids colliding with anyone else's exact "page:saved"
-- listener registration.
pcall(function()
  event.listen {
    name = "page:*",
    run = function(e)
      -- SB dispatches page:saved with THREE args (name, meta, created), so
      -- a multi-arg event carries e.data as an ARRAY; single-arg events
      -- carry the value directly. Both shapes handled.
      if e ~= nil and e.name == "page:saved" then
        local n = e.data
        if type(n) == "table" then n = n[1] end
        mikiedi.on_page_saved(n)
      end
    end,
  }
end)

-- v0.6 Draft tab: cheap change detector for the candidate shortlist (the Lua
-- env has no crypto). Length + strided byte sum; a collision only means one
-- extra candidate page gets checked — the bridge verifies every candidate
-- EXACTLY against the last published version, so a false positive is merely
-- wasted bytes, never a wrong row.
mikiedi.fingerprint = function(text)
  local len = #text
  local sum = 0
  for i = 1, len, 13 do sum = sum + string.byte(text, i) * (i % 97) end
  for i = math.max(1, len - 40), len do sum = sum + string.byte(text, i) * 3 end
  return len .. "-" .. (sum % 2147483647)
end

mikiedi.check_slug = function(slug)
  if slug == nil or slug == "" then return false, "Mikiedi: empty page name" end
  if #slug > 200 then return false, "Mikiedi: page name exceeds 200 characters" end
  if slug:sub(1, 1) == "/" or slug:sub(-1) == "/" or slug:find("//", 1, true) then
    return false, "Mikiedi: page name must not have leading/trailing/double slashes"
  end
  for seg in slug:gmatch("[^/]+") do
    if #seg > 80 then
      return false, "Mikiedi: page-name segment exceeds 80 characters: " .. seg
    end
    if not seg:match("^[a-z0-9%-]+$") then
      return false,
        "Mikiedi: '"
          .. slug
          .. "' is not a valid Cadet slug (lowercase letters, digits, hyphens; folders separated by /). Rename the page first — slugs are Cadet's identity for a page, so the bridge never renames silently."
    end
  end
  return true
end

mikiedi.settings = function()
  local url, token = "", ""
  local ok1, u = pcall(config.get, "mikiedi.bridgeUrl", "")
  if ok1 and type(u) == "string" then url = u end
  local ok2, t = pcall(config.get, "mikiedi.bridgeToken", "")
  if ok2 and type(t) == "string" then token = t end
  local opts = { autoRefresh = true, pullExclusions = {} }
  local okA, a = pcall(config.get, "mikiedi.autoRefresh", true)
  if okA and type(a) == "boolean" then opts.autoRefresh = a end
  local okX, x = pcall(config.get, "mikiedi.pullExclusions", "")
  if okX and type(x) == "string" and x ~= "" then
    for pat in x:gmatch("[^,]+") do
      local p = pat:gsub("%s+", "")
      if p ~= "" then table.insert(opts.pullExclusions, p) end
    end
  end
  return url, token, opts
end

mikiedi.excluded_from_pull = function(slug, exclusions)
  for _, pat in ipairs(exclusions or {}) do
    if slug == pat or slug:sub(1, #pat) == pat then return true end
  end
  return false
end

mikiedi.refresh_flag = function()
  local _, _, opts = mikiedi.settings()
  if opts.autoRefresh then return nil end
  return false -- explicit "do not refresh" for the bridge payload
end

local STATE_CHANGING_OPS = { publish = true, delete = true, resolve = true, undo = true, redo = true, prune = true }

mikiedi.call = function(payload)
  local url, token = mikiedi.settings()
  if url == "" then
    error("Mikiedi: bridge URL is not set — open Workbench → Configuration → Mikiedi and fill in Bridge URL, then Save and apply")
  end
  -- v0.3: every call carries the per-tab session id; state-changing ops also
  -- carry the retention policy composed from the configuration.
  payload.session = MIKIEDI_SESSION
  if STATE_CHANGING_OPS[payload.op] then
    payload.retention = mikiedi.retention()
  end
  local headers = { ["Content-Type"] = "application/json" }
  if token ~= "" then
    headers["Authorization"] = "Bearer " .. token
  end
  local resp = net.proxyFetch(url, { method = "POST", headers = headers, body = payload })
  -- 0.6.3: Cadet 0.14.1 platform race. The bun app-server hop can pipeline a
  -- forwarded request onto a gateway connection whose previous response body
  -- is still streaming; the gateway's HTTP parser then answers a bare
  -- "400 Bad Request" with an EMPTY body and closes the connection.
  -- App-level 400s always carry a JSON body, so an empty one identifies the
  -- platform race, not a bad payload. Retry on a fresh connection (the closed
  -- one is discarded); verified live 12/07 against a concurrency repro
  -- (h1 chunked bursts). Three attempts: under a burst even the retry can
  -- lose the same race once.
  local attempts = 0
  while resp ~= nil and resp.status == 400 and (resp.body == nil or resp.body == "")
    and attempts < 2 do
    attempts = attempts + 1
    mikiedi._proxy_400_retries = (mikiedi._proxy_400_retries or 0) + 1
    resp = net.proxyFetch(url, { method = "POST", headers = headers, body = payload })
  end
  if resp == nil then
    pcall(mikiedi.append_log, payload.op or "?", mikiedi.main_slug(payload), "error", "the bridge returned no response")
    error("Mikiedi: the bridge returned no response")
  end
  if resp.status ~= 200 then
    local detail = ""
    if type(resp.body) == "table" and resp.body.error ~= nil then
      detail = tostring(resp.body.error)
    else
      detail = tostring(resp.body)
    end
    pcall(mikiedi.append_log, payload.op or "?", mikiedi.main_slug(payload), "error", "HTTP " .. tostring(resp.status) .. ": " .. detail)
    error("Mikiedi: bridge error (HTTP " .. tostring(resp.status) .. "): " .. detail)
  end
  if type(resp.body) == "table" and resp.body.ok == false then
    pcall(mikiedi.append_log, payload.op or "?", mikiedi.main_slug(payload), "error", tostring(resp.body.error))
    error("Mikiedi: " .. tostring(resp.body.error))
  end
  -- Success: record the outcome on the Mikiedi/Log page.
  local outcome = "ok"
  local detail = ""
  if type(resp.body.result) == "table" and type(resp.body.result.pages) == "table" and type(resp.body.result.pages[1]) == "table" then
    local r = resp.body.result.pages[1]
    outcome = tostring(r.status or "ok")
    detail = tostring(r.detail or table.concat(r.issues or {}, "; "))
  end
  pcall(mikiedi.append_log, payload.op or "?", mikiedi.main_slug(payload), outcome, detail)
  return resp.body
end

mikiedi.describe_refresh = function(refresh)
  if refresh == nil then return "" end
  if refresh.ok then return " Index refresh: done." end
  return " Retrieval refresh is PENDING — run `assistant memory v3 rebuild-index` on the Cadet box."
end

mikiedi.conflict_page = function(slug, verdict, sbContent)
  local pageName = "Mikiedi/Conflicts/" .. slug
  local lines = {
    "A publication conflict was recorded for **" .. slug .. "**.",
    "",
    verdict.detail or "Cadet's copy and this space's copy both changed.",
    "",
    "## Cadet version",
    "",
    "```markdown",
    verdict.cadetContent or "(unavailable)",
    "```",
    "",
    "## SilverBullet version (rejected)",
    "",
    "```markdown",
    sbContent or "(not supplied)",
    "```",
    "",
    "Resolve from here: edit your copy to the intended final state and publish again " ..
      "(the bridge will record a fresh conflict if Cadet changed), or run **Mikiedi: Resolve conflict** " ..
      "to keep either side explicitly, or resolve on the Cadet side with op `resolve`.",
  }
  space.writePage(pageName, table.concat(lines, "\n"))
  return pageName
end

mikiedi.publish_pages = function(entries)
  -- entries: list of {slug=..., content=...}
  local payload = { op = "publish", pages = {} }
  for _, e in ipairs(entries) do
    table.insert(payload.pages, { slug = e.slug, content = e.content })
  end
  local rf = mikiedi.refresh_flag()
  if rf ~= nil then payload.refresh = rf end
  local resp = mikiedi.call(payload)
  local out = {}
  for _, r in ipairs(resp.result.pages) do
    local line = r.slug .. ": " .. r.status
    if r.status == "conflict" or r.status == "error" then
      line = line .. " — " .. (r.detail or table.concat(r.issues or {}, "; "))
    end
    table.insert(out, line)
  end
  local summary = table.concat(out, "\n")
  local suffix = mikiedi.describe_refresh(resp.result.refresh)
  if #resp.result.pages == 1 then
    local r = resp.result.pages[1]
    if r.status == "published" then
      editor.flashNotification("Published " .. r.slug .. " to Cadet memory." .. suffix)
    elseif r.status == "adopt-required" then
      if editor.confirm("This page already exists in Cadet memory but the bridge has no baseline for it yet.\n\nRecord the current Cadet version as the baseline (adopt), then publish your edit?", { destructive = false }) then
        local adopt = mikiedi.call({ op = "adopt", slugs = { r.slug } })
        local a = adopt.result.pages[1]
        if a.status == "unchanged" then
          local retry = mikiedi.call({ op = "publish", pages = { { slug = r.slug, content = entries[1].content } } })
          local rr = retry.result.pages[1]
          if rr.status == "published" then
            editor.flashNotification("Adopted baseline and published " .. r.slug .. "." .. mikiedi.describe_refresh(retry.result.refresh))
          else
            editor.alert("Mikiedi: adopt succeeded but publish still returned " .. rr.status .. ": " .. tostring(rr.detail))
          end
        else
          editor.alert("Mikiedi: adopt failed: " .. tostring(a.detail))
        end
      end
    elseif r.status == "conflict" then
      if editor.confirm("Cadet changed this page since your last sync. Open the conflict page with both versions?", { destructive = false }) then
        local cp = mikiedi.conflict_page(r.slug, r, entries[1].content)
        editor.flashNotification("Conflict recorded: " .. cp)
      else
        editor.flashNotification("Conflict recorded for " .. r.slug .. " — nothing was written to Cadet.", "warning")
      end
    elseif r.status == "stale-editor" then
      if editor.confirm("Another editor session (likely another SilverBullet tab) published this page very recently.\n\n" .. tostring(r.detail) .. "\n\nRefresh this page from Cadet now?", { destructive = false }) then
        local pr = mikiedi.call({ op = "page", slug = r.slug })
        if pr.result.content ~= nil then
          space.writePage(mikiedi.slug_page(r.slug), pr.result.content)
          editor.flashNotification("Mikiedi: '" .. r.slug .. "' refreshed from Cadet.")
        end
      else
        editor.flashNotification("Nothing was written; your copy is unchanged locally.", "warning")
      end
    else
      editor.alert("Mikiedi publish result:\n" .. summary)
    end
  else
    editor.flashNotification("Mikiedi published " .. #entries .. " pages." .. suffix)
  end
end

command.define {
  name = "Mikiedi: Add current page to draft",
  run = function()
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      local slug = mikiedi.page_slug(name)
      if slug == nil then
        editor.alert("Mikiedi: library/config pages (Library/*, CONFIG, Mikiedi/*) and pages outside the configured prefix are never published.")
        return
      end
      local valid, why = mikiedi.check_slug(slug)
      if not valid then
        editor.alert(why)
        return
      end
      local text = editor.getText()
      if text:match("^%-%-%-") == nil then
        if editor.confirm("This page has no frontmatter. Prepend a Mikiedi scaffold (title, slug, empty tags and links)?") then
          text = table.concat({ "---", "title: " .. slug, "slug: " .. slug, "tags:", "links:", "---", "", text }, "\n")
          space.writePage(name, text)
        end
      end
      -- Rename guard: a stale frontmatter slug after a rename would silently
      -- publish under a different identity than the page says it is. Cadet
      -- identity is the bare slug, so the guard compares against that (the
      -- SB page name may carry the v0.6.8 namespace prefix).
      local fm = text:match("^%-%-%-\n(.-)\n%-%-%-")
      if fm then
        local declared = fm:match("^slug:%s*(%S+)")
        if declared and declared ~= slug then
          if not editor.confirm("Frontmatter says slug: " .. declared .. ", but this page is '" .. slug .. "'. Cadet identity comes from the page NAME ('" .. slug .. "'). If you renamed this page, consider that cross-references in Cadet still point at the old slug.\n\nPublish anyway under '" .. slug .. "'?") then
            return
          end
        end
      end
      -- v0.6.7 (Wyatt): the page-related commands are draft-oriented now —
      -- this STAGES the page for the next Publish instead of publishing
      -- immediately. The Queue list carries the queued row; the panel's
      -- Publish button (or per-row publish) sends it.
      local resp = mikiedi.call({ op = "queue", slug = slug, action = "publish" })
      if resp.ok and resp.result and resp.result.status == "queued" then
        editor.flashNotification("Mikiedi: '" .. slug .. "' added to the draft queue — it shows in the Queue list; Publish carries it.")
      else
        editor.alert("Mikiedi queue failed: " .. tostring(resp.error or "unknown"))
      end
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Add page to draft…",
  run = function()
    local ok, err = pcall(function()
      local options = {}
      for _, meta in ipairs(space.listPages()) do
        local name = meta.name or meta
        local s = mikiedi.page_slug(name)
        if s then
          local valid = mikiedi.check_slug(s)
          if valid then
            table.insert(options, { name = s, value = s })
          end
        end
      end
      if #options == 0 then
        editor.alert("Mikiedi: no publishable pages found (all pages are library/config pages, outside the configured prefix, or have invalid slugs).")
        return
      end
      local picked = editor.filterBox("Publish page:", options, "Only pages with valid Cadet slugs are listed")
      if picked == nil then return end
      local text = space.readPage(mikiedi.slug_page(picked.value))
      -- v0.6.7 (Wyatt): draft-oriented — stage the picked page for the next
      -- Publish instead of publishing it now.
      local resp = mikiedi.call({ op = "queue", slug = picked.value, action = "publish" })
      if resp.ok and resp.result and resp.result.status == "queued" then
        editor.flashNotification("Mikiedi: '" .. picked.value .. "' added to the draft queue — it shows in the Queue list; Publish carries it.")
      else
        editor.alert("Mikiedi queue failed: " .. tostring(resp.error or "unknown"))
      end
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Refresh from Cadet",
  run = function()
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      local slug = mikiedi.page_slug(name)
      if slug == nil then
        editor.alert("Mikiedi: library/config pages and pages outside the configured prefix are not part of the bridge.")
        return
      end
      local valid, why = mikiedi.check_slug(slug)
      if not valid then
        editor.alert(why)
        return
      end
      local text = editor.getText()
      local resp = mikiedi.call({ op = "sync", slug = slug, content = text })
      local v = resp.result
      if v.action == "current" then
        editor.flashNotification("Mikiedi: this page matches Cadet memory.")
      elseif v.action == "update" then
        if editor.confirm("Cadet has a newer version of this page. Replace your copy with Cadet's version?", { destructive = true }) then
          space.writePage(name, v.cadetContent)
          editor.flashNotification("Mikiedi: page updated from Cadet.")
        end
      elseif v.action == "publish-from-editor" then
        if editor.confirm("Your copy has edits and Cadet is unchanged since your last publish. Publish now?", { destructive = false }) then
          mikiedi.publish_pages({ { slug = slug, content = text } })
        end
      elseif v.action == "deleted-in-cadet" then
        if editor.confirm("This page no longer exists in Cadet memory. Delete it in SilverBullet too?\n\n" .. tostring(v.detail), { destructive = true }) then
          space.deletePage(name)
          editor.flashNotification("Mikiedi: page deleted from the space.")
        end
      elseif v.action == "conflict" then
        local cp = mikiedi.conflict_page(slug, v, text)
        editor.flashNotification("Conflict recorded: " .. cp, "warning")
      else
        editor.alert("Mikiedi: unexpected sync verdict: " .. tostring(v.action))
      end
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Pull all pages from Cadet",
  run = function()
    local ok, err = pcall(function()
      local url, token, opts = mikiedi.settings()
      local resp = mikiedi.call({ op = "fetchAll" })
      local pages = resp.result.pages
      local candidates = {}
      for _, p in ipairs(pages) do
        if not mikiedi.excluded_from_pull(p.slug, opts.pullExclusions) then
          table.insert(candidates, p)
        end
      end
      if #candidates == 0 then
        editor.alert("Mikiedi: Cadet memory has no pullable pages (or all are excluded by the pull-exclusions setting).")
        return
      end
      if not editor.confirm("Pull " .. #candidates .. " pages from Cadet memory into this space?\n\nPages that do not exist here yet are written as-is. Pages that already exist here with DIFFERENT content are left untouched (your local edits win locally); they are listed in the report so you can decide per page with 'Mikiedi: Refresh from Cadet'.") then
        return
      end
      local written, same, kept = {}, {}, {}
      for _, p in ipairs(candidates) do
        local exists, current = pcall(space.readPage, mikiedi.slug_page(p.slug))
        if exists and type(current) == "string" then
          if current == p.content then
            table.insert(same, p.slug)
          else
            table.insert(kept, p.slug)
          end
        else
          space.writePage(mikiedi.slug_page(p.slug), p.content)
          table.insert(written, p.slug)
        end
      end
      local lines = {
        "# Mikiedi pull report",
        "",
        "Pulled from Cadet memory at " .. resp.result.generatedAt .. ".",
        "",
        "- Written into this space: **" .. #written .. "**",
        "- Already identical: **" .. #same .. "**",
        "- Kept local edits (Cadet copy differs — refresh per page to overwrite): **" .. #kept .. "**",
        "",
      }
      if #kept > 0 then
        table.insert(lines, "## Pages with local edits (NOT overwritten)")
        table.insert(lines, "")
        for _, s in ipairs(kept) do table.insert(lines, "- " .. s) end
        table.insert(lines, "")
      end
      if #written > 0 then
        table.insert(lines, "## Pages written")
        table.insert(lines, "")
        for _, s in ipairs(written) do table.insert(lines, "- " .. s) end
        table.insert(lines, "")
      end
      space.writePage("Mikiedi/Pull", table.concat(lines, "\n"))
      editor.flashNotification("Mikiedi: pulled " .. #written .. " new, " .. #same .. " identical, " .. #kept .. " kept local. Report: Mikiedi/Pull")
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Queue current page for deletion",
  run = function()
    -- v0.6.7 (Wyatt): draft-oriented — the command QUEUES a deletion instead
    -- of deleting from Cadet memory now. Deleting the SilverBullet copy IS
    -- the queue: the sweep turns it into a queued-deletion row, and
    -- publishing that row carries the deletion (CAS-guarded, pre-image
    -- snapshotted). The row's minus button restores the page if this was a
    -- mistake.
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      local slug = mikiedi.page_slug(name)
      if slug == nil then
        editor.alert("Mikiedi: library/config pages and pages outside the configured prefix are not part of the bridge.")
        return
      end
      local valid, why = mikiedi.check_slug(slug)
      if not valid then
        editor.alert(why)
        return
      end
      local pageResp = mikiedi.call({ op = "page", slug = slug })
      local inCadet = pageResp.ok and pageResp.result and pageResp.result.hash ~= nil
      local msg
      if inCadet then
        msg = "Queue '" .. slug .. "' for deletion from Cadet memory?\n\nThe SilverBullet copy is deleted now; the deletion carries to Cadet memory when you Publish the queued-deletion row in the panel (CAS-guarded: it only goes through if Cadet's page still matches what the bridge last saw, and the previous version is snapshotted first). Cancel keeps everything."
      else
        msg = "This page does not exist in Cadet memory. Delete the SilverBullet copy? Nothing carries to Cadet."
      end
      if not editor.confirm(msg, { destructive = true }) then
        return
      end
      space.deletePage(name)
      editor.flashNotification(inCadet
        and "Mikiedi: '" .. slug .. "' queued for deletion — publish the queued-deletion row in the panel to carry it to Cadet."
        or "Mikiedi: local copy deleted (nothing existed in Cadet).")
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Resolve conflict",
  run = function()
    local ok, err = pcall(function()
      local status = mikiedi.call({ op = "status" }).result
      local conflicts = status.conflicts or {}
      if #conflicts == 0 then
        editor.flashNotification("Mikiedi: no unresolved conflicts.")
        return
      end
      local current = editor.getCurrentPage()
      local slug = current:match("^Mikiedi/Conflicts/(.+)$")
      if slug == nil then
        if #conflicts == 1 then
          slug = conflicts[1].slug
        else
          local options = {}
          for _, c in ipairs(conflicts) do
            table.insert(options, { name = c.slug, value = c.slug })
          end
          local picked = editor.filterBox("Resolve which conflict?", options, "Unresolved conflicts recorded by the bridge")
          if picked == nil then return end
          slug = picked.value
        end
      end
      local known = false
      for _, c in ipairs(conflicts) do
        if c.slug == slug then known = true end
      end
      if not known then
        editor.alert("Mikiedi: no unresolved conflict recorded for '" .. slug .. "'.")
        return
      end
      local picked = editor.filterBox("Resolve '" .. slug .. "':", {
        { name = "Keep Cadet's version (discard this space's copy)", value = "keep-cadet" },
        { name = "Publish this space's version (overwrite Cadet)", value = "publish-sb" },
      }, "The other version is preserved in the conflict page either way")
      if picked == nil then return end
      local payload = { op = "resolve", slug = slug, action = picked.value }
      if picked.value == "publish-sb" then
        local okr, sbText = pcall(space.readPage, mikiedi.slug_page(slug))
        if not okr or type(sbText) ~= "string" then
          editor.alert("Mikiedi: no SilverBullet copy of '" .. slug .. "' found to publish.")
          return
        end
        payload.content = sbText
      end
      local rf = mikiedi.refresh_flag()
      if rf ~= nil then payload.refresh = rf end
      local resp = mikiedi.call(payload)
      local r = resp.result.pages[1]
      if r.status ~= "resolved" then
        editor.alert("Mikiedi: resolve returned '" .. tostring(r.status) .. "': " .. tostring(r.detail))
        return
      end
      if picked.value == "keep-cadet" then
        local pr = mikiedi.call({ op = "page", slug = slug })
        if pr.result.content ~= nil then
          space.writePage(mikiedi.slug_page(slug), pr.result.content)
        end
        editor.flashNotification("Mikiedi: kept Cadet's version of '" .. slug .. "' and updated the local copy." .. mikiedi.describe_refresh(resp.result.refresh))
      else
        editor.flashNotification("Mikiedi: published this space's version of '" .. slug .. "'." .. mikiedi.describe_refresh(resp.result.refresh))
      end
      pcall(space.deletePage, "Mikiedi/Conflicts/" .. slug)
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Status",
  run = function()
    local ok, err = pcall(function()
      local status = mikiedi.call({ op = "status" }).result
      local pages = mikiedi.call({ op = "pages" }).result.pages
      local lines = {
        "# Mikiedi status",
        "",
        "Bridge version: **" .. status.version .. "** · Concept pages: **" .. status.pageCount .. "**",
        "",
        "Concepts directory: `" .. status.conceptsDir .. "`" .. (status.conceptsDirIsDefault and " (Cadet default)" or " (OVERRIDE — not the default memory store)"),
        "",
      }
      if status.pendingRefresh then
        table.insert(lines, "**Retrieval refresh is PENDING.** Run `assistant memory v3 rebuild-index` on the Cadet box, or Mikiedi: refresh via the bridge's `refresh` op.")
        table.insert(lines, "")
      end
      if status.lastRefresh then
        table.insert(lines, "Last refresh: " .. status.lastRefresh.at .. " — " .. (status.lastRefresh.ok and "ok" or "FAILED") .. " · " .. tostring(status.lastRefresh.detail))
        table.insert(lines, "")
      end
      if #status.conflicts > 0 then
        table.insert(lines, "## Unresolved conflicts (" .. #status.conflicts .. ")")
        table.insert(lines, "")
        for _, c in ipairs(status.conflicts) do
          table.insert(lines, "- **" .. c.slug .. "** — " .. c.at)
        end
        table.insert(lines, "")
      end
      table.insert(lines, "## Pages")
      table.insert(lines, "")
      table.insert(lines, "| Slug | Changed | Last published | Conflict |")
      table.insert(lines, "| --- | --- | --- | --- |")
      for _, p in ipairs(pages) do
        table.insert(lines, "| " .. p.slug .. " | " .. p.mtime .. " | " .. tostring(p.lastPublishedAt or "—") .. " | " .. tostring(p.conflict or "—") .. " |")
      end
      table.insert(lines, "")
      table.insert(lines, "Recent bridge journal:")
      table.insert(lines, "")
      table.insert(lines, "```")
      for _, j in ipairs(status.journalTail or {}) do
        table.insert(lines, j.at .. " " .. j.op .. " " .. j.slug .. " " .. j.outcome)
      end
      table.insert(lines, "```")
      space.writePage("Mikiedi/Status", table.concat(lines, "\n"))
      editor.flashNotification("Mikiedi status written to Mikiedi/Status")
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Adopt Cadet state",
  run = function()
    local ok, err = pcall(function()
      if not editor.confirm("Record the CURRENT Cadet versions of all pages as the bridge baseline?\n\nThis changes no pages. It tells the bridge what your editor has last seen, so future publishes are guarded against exactly those versions. Do this once after first install, or after you know the whole memory store changed outside the bridge.", { destructive = true }) then
        return
      end
      local resp = mikiedi.call({ op = "adopt", slugs = "all" })
      editor.flashNotification("Mikiedi: adopted " .. #resp.result.pages .. " pages as baseline.")
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

-- ---------------------------------------------------------------------------
-- v0.3: version history panel, undo/redo, retention pruning
-- ---------------------------------------------------------------------------

local MIKIEDI_REPO = "https://github.com/wyattkuhns/Mikiedi"

mikiedi.json = function(tbl)
  local ok, out = pcall(js.stringify, tbl)
  if ok then return out:gsub("<", "\\u003c") end
  return "{}"
end

-- Ensures the Mikiedi/Help page exists, then returns its name.
mikiedi.ensure_help = function()
  local name = "Mikiedi/Help"
  local ok, existing = pcall(space.readPage, name)
  if not (ok and type(existing) == "string" and #existing > 0) then
    local body = {
      "# Mikiedi help",
      "",
      "Mikiedi is the bridge between this SilverBullet space and a Cadet assistant's memory store.",
      "Pages you publish here are validated, revision-guarded (CAS), snapshotted, journaled, and versioned",
      "on the Cadet side. Conflicts are preserved, never auto-resolved.",
      "",
      "## Commands",
      "",
      "- **Mikiedi: Pull all pages from Cadet** — fetch the whole store into this space (local edits never overwritten).",
      "- **Mikiedi: Add current page to draft / Add page to draft…** — stage pages for the next Publish (draft queue).",
      "- **Mikiedi: Refresh from Cadet** — pull the canonical version with conflict safety.",
      "- **Mikiedi: Queue current page for deletion** — delete the local copy now; the Cadet deletion carries on the next Publish (CAS-guarded, pre-image kept).",
      "- **Mikiedi: Resolve conflict** — keep Cadet's or publish this space's version.",
      "- **Mikiedi: Show panel** — the log/version panel: recent operations with timestamps,",
      "  git-style diffs between versions, undo/redo, click-through to pages.",
      "- **Mikiedi: Undo current page / Redo current page** — step the Cadet page back/forward through recent states.",
      "- **Mikiedi: Apply retention now** — prune the Cadet-side log and versions per the configured retention.",
      "- **Mikiedi: Status / Adopt Cadet state** — sync diagnostics and baseline recording.",
      "",
      "## Root pages",
      "",
      "The assistant's workspace-root files — `now`, `soul`, `identity`, `heartbeat` — are included",
      "as regular editable pages. They have no frontmatter and cannot be deleted through the bridge;",
      "publishing them writes straight back to the assistant's live state files, so treat them with",
      "the same care as any other page.",
      "",
      "## Retention settings",
      "",
      "Workbench → Configuration → Mikiedi: separate retention for the **log** (the operation journal) and",
      "**versions** (the full page copies behind diffs and undo/redo). Each takes an amount plus a unit —",
      "seconds, minutes, hours, days, years — or `forever` (keep everything) / `never`.",
      "`never` on the log stops recording new entries; `never` on versions disables undo/redo.",
      "",
      "## Multiple tabs / sessions",
      "",
      "If two SilverBullet tabs have the same page open, publishing from a stale tab is refused with a",
      "'refresh first' advisory inside a short window after the other tab's publish. Nothing is overwritten",
      "silently; refresh and publish again.",
      "",
      "Repo: " .. MIKIEDI_REPO,
    }
    space.writePage(name, table.concat(body, "\n"))
  end
  return name
end

-- ---------------------------------------------------------------------------
-- v0.5: sidebar panel — native-style chrome, tabs (Logs / Conflicts), hidden
-- screens (Settings / Help / Changelog), dock switcher (left / right since
-- v0.5.5; bottom/modal removed), and a live refresh indicator. The panel
-- script talks to Lua over invokeCommand polls; the bridge token never
-- enters the panel iframe.
-- ---------------------------------------------------------------------------

local MIKIEDI_VERSION = "0.6.8"

-- Settings snapshot for the panel. Reads every setting the Settings screen
-- edits. The bridge token is deliberately NEVER included here: it is a
-- write-only field in the panel UI.
mikiedi.settings_snapshot = function()
  local url, _token, opts = mikiedi.settings()
  local ok1, la = pcall(config.get, "mikiedi.logRetentionAmount", "30")
  local ok2, lu = pcall(config.get, "mikiedi.logRetentionUnit", "days")
  local ok3, va = pcall(config.get, "mikiedi.versionRetentionAmount", "90")
  local ok4, vu = pcall(config.get, "mikiedi.versionRetentionUnit", "forever")
  local dock = "rhs"
  local okD, dv = pcall(config.get, "mikiedi.dock", "rhs")
  if okD and type(dv) == "string" and dv ~= "" then dock = dv end
  local ok5, da = pcall(config.get, "mikiedi.draftDupAlways", false)
  -- v0.6.8: namespace prefix. ABSENT config key = never configured (the
  -- panel pre-fills the default "Cadet"); an empty string = explicitly
  -- disabled. Only a configured value is sent back.
  local okPfx, pv = pcall(config.get, "mikiedi.prefix", nil)
  local excl = ""
  if type(opts.pullExclusions) == "table" then excl = table.concat(opts.pullExclusions, ", ") end
  local okX, xr = pcall(config.get, "mikiedi.pullExclusions", "")
  if (excl == "") and okX and type(xr) == "string" then excl = xr end
  return {
    bridgeUrl = url,
    autoRefresh = opts.autoRefresh,
    draftDupAlways = ok5 and da == true,
    prefix = (okPfx and type(pv) == "string") and pv or nil,
    pullExclusions = excl,
    logRetentionAmount = tostring(ok1 and la or "30"),
    logRetentionUnit = tostring(ok2 and lu or "days"),
    versionRetentionAmount = tostring(ok3 and va or "90"),
    versionRetentionUnit = tostring(ok4 and vu or "forever"),
    dock = dock,
  }
end

-- Data the panel renders: operation log, current page's version history and
-- diffs, conflicts, settings. Rebuilt on demand ("Mikiedi: Panel data").
mikiedi.panel_payload = function()
  local name = editor.getCurrentPage()
  local slug = nil
  local mapped = mikiedi.page_slug(name)
  if mapped then
    local valid = mikiedi.check_slug(mapped)
    if valid then slug = mapped end
  end

  local entries = {}
  local okL, logResp = pcall(mikiedi.call, { op = "log", count = 50 })
  if okL and logResp.result and logResp.result.entries then entries = logResp.result.entries end

  local versions, currentHash, undoCount, redoCount, diffs = {}, nil, 0, 0, {}
  if slug ~= nil then
    local okV, vResp = pcall(mikiedi.call, { op = "versions", slug = slug })
    if okV and vResp.result and vResp.result.versions then
      versions = vResp.result.versions
      currentHash = vResp.result.currentHash
      undoCount = vResp.result.undoCount or 0
      redoCount = vResp.result.redoCount or 0
      -- Precompute diffs: consecutive pairs and each recent version vs the
      -- current state, capped at the 10 most recent versions.
      -- versions[] is oldest-first (v0 = earliest); label by that numbering.
      local start = math.max(1, #versions - 9)
      for i = start, #versions do
        local vi = i - 1
        local okD, dResp = pcall(mikiedi.call, { op = "diff", slug = slug, from = versions[i].hash or "", to = "current" })
        if okD and dResp.result and dResp.result.hunks then
          table.insert(diffs, { label = "v" .. vi .. " → current", hunks = dResp.result.hunks })
        end
        if i > start then
          local okD2, d2 = pcall(mikiedi.call, { op = "diff", slug = slug, from = versions[i - 1].hash or "", to = versions[i].hash or "" })
          if okD2 and d2.result and d2.result.hunks then
            table.insert(diffs, { label = "v" .. (vi - 1) .. " → v" .. vi, hunks = d2.result.hunks })
          end
        end
      end
    end
  end

  local conflicts, bridge_version = {}, nil
  local okS, sResp = pcall(mikiedi.call, { op = "status" })
  if okS and sResp.result then
    conflicts = sResp.result.conflicts or {}
    bridge_version = sResp.result.version
  end

  -- v0.6 Draft tab: pages whose draft differs from the version the bridge
  -- has on file as the Cadet state (three-version model, v0.6.1). The
  -- candidate shortlist runs here (mtime/fingerprint cache + standing
  -- chips); the bridge verifies every candidate EXACTLY against the
  -- baseline (last published content, else the synced Cadet copy) and
  -- answers "unchanged" for pages that match, which drops them out.
  -- Pages with a live conflict or error chip are re-sent every refresh
  -- (mikiedi._draft_chips) so their chip survives unchanged content until
  -- the underlying problem clears or the user clears the row.
  local drafts = {}
  do
    local okP, pResp = pcall(mikiedi.call, { op = "pages" })
    if okP and pResp.result and type(pResp.result.pages) == "table" then
      local known = {}
      for _, p in ipairs(pResp.result.pages) do known[p.slug] = p end
      local cache = mikiedi._draft_fp_cache or {}
      local chips = mikiedi._draft_chips or {}
      local gone = mikiedi._draft_del_gone or {}
      -- v0.6.7 draft queue (Wyatt): pages the user explicitly added to the
      -- draft workflow are ALWAYS candidates — the queued row must survive
      -- even when its content matches the baseline.
      local queued = {}
      local okQ, qResp = pcall(mikiedi.call, { op = "queueList" })
      if okQ and qResp.result and type(qResp.result.queued) == "table" then
        for _, q in ipairs(qResp.result.queued) do queued[q.slug] = true end
      end
      local nowfp, entries, delSent, names = {}, {}, {}, {}
      -- A page whose last bridge verdict was a DRAFT state (new / changed /
      -- conflict / error) keeps being re-sent until the bridge resolves it:
      -- "seen" must never mean "handled", or an unresolved situation would
      -- silently drop out of the list.
      local DRAFT_STATE = { new = true, changed = true, conflict = true, error = true }
      for _, meta in ipairs(space.listPages()) do
        local name = meta.name or meta
        -- v0.6.8: the bridge speaks in BARE slugs; with a namespace prefix
        -- configured, only pages under "<prefix>/" are Mikiedi pages and
        -- `slug` is the bare name. `names` is keyed by the bare slug so the
        -- queued-deletion sweep below compares like with like.
        local slug = mikiedi.page_slug(name)
        names[slug or name] = true
        if slug and gone[name] then gone[slug] = nil end -- page is back in the space
        if slug and mikiedi.check_slug(slug) then
          local info = known[slug]
          local c = cache[slug]
          local mt = meta.lastModified
          if info ~= nil and info.conflict ~= nil then
            chips[slug] = true
          end
          local okR, text = pcall(space.readPage, name)
          if okR and type(text) == "string" then
            local fp = mikiedi.fingerprint(text)
            nowfp[slug] = { fp = fp, mt = mt, status = c and c.status or nil }
            local changed = false
            if info == nil or info.lastPublishedAt == nil then
              -- Never published from this space: always a candidate. The
              -- fingerprint cache only gates pages the bridge already has a
              -- published baseline for.
              changed = true
            elseif chips[slug] then
              changed = true -- conflict/error chip still standing
            elseif queued[slug] then
              changed = true -- v0.6.7: queued pages always re-verify
            elseif c == nil then
              changed = true -- first look at this page since the env booted
            elseif c.fp ~= fp then
              changed = true
            elseif DRAFT_STATE[c.status] then
              changed = true -- unresolved on the bridge side: re-verify
            elseif mt ~= nil and c.mt ~= nil and mt > c.mt then
              changed = true
            end
            if changed then table.insert(entries, { slug = slug, content = text }) end
          end
        end
      end
      -- v0.6.4 queued deletions: pages the bridge has on file as the Cadet
      -- state (a baseline) that no longer exist in this space. They ride the
      -- same drafts round; the bridge answers per slug, and a "gone on both
      -- sides" answer is remembered (keyed by the Cadet hash) so the slug
      -- stops cycling through every sweep.
      for slug, p in pairs(known) do
        if p.baselined and not names[slug] and gone[slug] ~= tostring(p.hash) then
          delSent[slug] = tostring(p.hash)
          table.insert(entries, { slug = slug, deleted = true })
        end
      end
      if #entries > 0 then
        -- A-Z before sending: the bridge caps its per-row diff text at a
        -- fixed count, so a deterministic order keeps the capped rows sorted
        -- to the end of the panel list.
        table.sort(entries, function(a, b) return a.slug < b.slug end)
        local okD, dResp = pcall(mikiedi.call, { op = "drafts", pages = entries })
        if okD and dResp.result and type(dResp.result.pages) == "table" then
          -- Only adopt the new fingerprint cache on a SUCCESSFUL drafts round:
          -- a failed call must not mark changed pages as already-seen (they
          -- would silently drop out of the list until they change again).
          for _, d in ipairs(dResp.result.pages) do
            if nowfp[d.slug] then nowfp[d.slug].status = tostring(d.status or "") end
          end
          mikiedi._draft_fp_cache = nowfp
          local stillChips = {}
          for _, d in ipairs(dResp.result.pages) do
            local st = tostring(d.status or "")
            if st == "conflict" or st == "error" or st == "deleted" then
              stillChips[d.slug] = true
            end
            if st == "changed" or st == "new" or st == "conflict" or st == "error" or st == "deleted" then
              table.insert(drafts, d)
            end
            -- A queued-deletion candidate the bridge calls resolved (page is
            -- gone on both sides, or already deleted) stops being re-sent
            -- until Cadet's copy changes or the page returns to this space.
            if delSent[d.slug] and (st == "unchanged" or st == "dismissed") then
              gone[d.slug] = delSent[d.slug]
            end
          end
          mikiedi._draft_del_gone = gone
          -- Only replace the chip set on a SUCCESSFUL drafts round: a failed
          -- call must not erase the standing chips it never saw.
          mikiedi._draft_chips = stillChips
        end
      end
    end
  end

  local settings = {}
  local okSet, setResp = pcall(mikiedi.settings_snapshot)
  if okSet and type(setResp) == "table" then settings = setResp end

  local payload = {
    version = MIKIEDI_VERSION,
    slug = slug,
    currentHash = currentHash,
    versions = versions,
    undoCount = undoCount,
    redoCount = redoCount,
    entries = entries,
    diffs = diffs,
    conflicts = conflicts,
    drafts = drafts,
    settings = settings,
    repo = MIKIEDI_REPO,
    bridge_version = bridge_version,
  }
  if mikiedi.demo_on() then mikiedi.demo_payload(payload, slug) end
  return payload
end

mikiedi.panel_modes = { lhs = "0 0 340px", rhs = "0 0 340px" }  -- bhs/modal docks removed v0.5.5

-- TEMPORARY (v0.5.x demo mode): fake log rows, conflicts, versions, diffs and
-- a fake release so every panel layout and notification dot can be reviewed
-- without real bridge traffic. Toggle with "Mikiedi: Toggle demo data".
mikiedi.demo_on = function()
  local ok, v = pcall(config.get, "mikiedi.demo", false)
  return ok and v == true
end

mikiedi.demo_payload = function(payload, slug)
  -- Fake a bridge-side version so the version-mismatch warn banner can be
  -- reviewed without touching the real bridge.
  payload.bridge_version = "0.4.9"
  -- Demo banners: both update prompts (critical + non-critical) and an
  -- excessively long lorem ipsum so the "More" popup can be exercised.
  local lorem = string.rep("Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. ", 12)
  payload.demo_notices = {
    -- v0.6.5: the fake update banners live here NO MORE — the update banner
    -- and the version dot now both derive from the demo release in
    -- loadUpdates (one value, one operation). This list only carries
    -- notices that have no other source.
    { id = "demo-lorem", tone = "info", text = lorem },
  }
  payload.entries = {
    { at = "2026-11-29T15:20:00Z", op = "refresh", slug = slug or "demo-index", outcome = "unchanged", detail = "demo row — refresh, nothing changed" },
    { at = "2026-11-29T15:15:00Z", op = "delete", slug = "demo-old", outcome = "deleted", detail = "demo row — deleted on both sides" },
    { at = "2026-11-29T15:12:00Z", op = "publish", slug = "demo-long", outcome = "error", detail = "demo row — bridge returned an error" },
    { at = "2026-11-29T15:10:00Z", op = "pull", slug = "demo-tasks", outcome = "created", detail = "demo row — new page appeared in Cadet" },
    { at = "2026-11-29T15:05:00Z", op = "publish", slug = "demo-note", outcome = "conflict", detail = "demo row — changed in Cadet since the last sync" },
    { at = "2026-11-29T15:00:00Z", op = "publish", slug = slug or "demo-index", outcome = "published", detail = "demo row — published cleanly" },
  }
  payload.conflicts = {
    { slug = "demo-note", at = "2026-11-29T15:05:00Z" },
    { slug = "demo-long", at = "2026-11-29T15:12:00Z" },
    { slug = "wyatt-kuhns", at = "2026-11-28T09:00:00Z" },
  }
  payload.versions = {
    { hash = "demo0001", at = "2026-11-29T14:00:00Z", op = "publish", outcome = "published" },
    { hash = "demo0002", at = "2026-11-29T14:30:00Z", op = "publish", outcome = "published" },
    { hash = "demo0003", at = "2026-11-29T15:00:00Z", op = "publish", outcome = "published" },
  }
  payload.currentHash = "demo0003"
  payload.undoCount = 2
  payload.redoCount = 1
  payload.diffs = {
    { label = "v0 → v1", hunks = { { aStart = 1, bStart = 1, lines = {
      { type = "ctx", text = "## Demo page" },
      { type = "del", text = "This is the old demo line." },
      { type = "add", text = "This is the new demo line." },
      { type = "ctx", text = "Another context line." },
    } } } },
    { label = "v1 → v2", hunks = { { aStart = 2, bStart = 2, lines = {
      { type = "ctx", text = "## Demo page" },
      { type = "ctx", text = "This is the new demo line." },
      { type = "add", text = "A third demo line, added last." },
    } } } },
    { label = "v2 → current", hunks = { { aStart = 3, bStart = 3, lines = {
      { type = "ctx", text = "## Demo page" },
      { type = "add", text = "The current draft line, not yet published." },
    } } } },
  }
  payload.demo = true
  -- v0.6 Draft tab demo rows: exercise every chip state, both diff modes,
  -- pagination at the default 10-per-page, and an empty Recents panel.
  local function dh(aStart, bStart, lines)
    return { aStart = aStart, bStart = bStart, lines = lines }
  end
  payload.drafts = {
    { slug = "tailscale-new", status = "changed", adds = 2, dels = 1, net = 1, hasMeta = true, baselineAt = "2026-11-30T10:00:00Z",
      contentHunks = { dh(1, 1, {
        { type = "ctx", a = 1, b = 1, text = "# Tailscale" },
        { type = "add", b = 2, text = "Hello, world." },
        { type = "del", a = 2, text = "Hi, vellum." },
        { type = "ctx", a = 3, b = 3, text = "" },
        { type = "ctx", a = 4, b = 4, text = "The quick" },
        { type = "ctx", a = 5, b = 5, text = "brown fox" },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "ctx", a = 1, b = 1, text = "title: Tailscale" },
        { type = "add", b = 2, text = "tags: [network, vpn]" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "del", "off", "off", "off" } },
    { slug = "tailscale-vault", status = "changed", adds = 0, dels = 3, net = -3, hasMeta = false, baselineAt = "2026-11-29T18:00:00Z",
      contentHunks = { dh(4, 4, {
        { type = "del", a = 4, text = "- vault route 10.0.6.0/24" },
        { type = "del", a = 5, text = "- vault route 10.0.7.0/24" },
        { type = "del", a = 6, text = "- vault route 10.0.8.0/24" },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "del", "del", "del", "off" } },
    { slug = "wyatt-kuhns", status = "conflict", adds = 1, dels = 1, net = 0, hasMeta = false, baselineAt = "2026-11-28T09:00:00Z",
      detail = "Cadet's copy and this space's copy both changed — resolve from the Conflicts tab",
      contentHunks = { dh(2, 2, {
        { type = "del", a = 2, text = "Draft: update the hub page." },
        { type = "add", b = 2, text = "Draft: rewrite the hub page intro." },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "del", "off", "off", "off" } },
    { slug = "vellum-platform", status = "error", adds = 0, dels = 0, net = 0, hasMeta = true, baselineAt = "2026-11-27T12:00:00Z",
      detail = "Mikiedi: validate failed: frontmatter block is never closed (no second '---' line)",
      contentHunks = { dh(1, 1, {
        { type = "ctx", a = 1, b = 1, text = "# Vellum platform" },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "tags: [platform]" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "off", "off", "off", "off" } },
    { slug = "canvas-brief", status = "changed", adds = 14, dels = 9, net = 5, hasMeta = false, baselineAt = "2026-11-26T08:00:00Z",
      contentHunks = { dh(3, 3, {
        { type = "del", a = 3, text = "The coursework brief was weekly." },
        { type = "add", b = 3, text = "The coursework brief is future-only, full term." },
        { type = "ctx", a = 4, b = 4, text = "Front-load Wed/Fri, Saturday fine." },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "add", "add", "del", "add", "off" } },
    { slug = "aardvark-notes", status = "new", adds = 3, dels = 0, net = 3, hasMeta = false,
      contentHunks = { dh(0, 1, {
        { type = "add", b = 1, text = "# Aardvark notes" },
        { type = "add", b = 2, text = "Brand new page, never published." },
        { type = "add", b = 3, text = "Third line." },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "add", "add", "add", "add", "add" } },
    { slug = "backup-discipline", status = "changed", adds = 25, dels = 20, net = 5, hasMeta = true, baselineAt = "2026-11-25T16:00:00Z",
      contentHunks = { dh(10, 10, {
        { type = "del", a = 10, text = "Single copy on the box." },
        { type = "add", b = 10, text = "3-2-1: three copies, two media, one off-box." },
        { type = "ctx", a = 11, b = 11, text = "Audit every shipped archive." },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "add", b = 1, text = "tags: [backup]" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "add", "add", "del", "del", "off" } },
    -- v0.6.4 demo rows: a queued deletion, a second error flavor, and a
    -- full-page rewrite so the red/green pill alternation has something to
    -- show.
    { slug = "old-scratch", status = "deleted", adds = 0, dels = 5, net = -5, hasMeta = true, baselineAt = "2026-11-20T09:00:00Z",
      detail = "Deleted from this space but still in Cadet memory. Publishing carries the deletion (CAS-guarded; Cadet's current copy is snapshotted first).",
      contentHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "# Old scratch" },
        { type = "del", a = 2, text = "Leftover notes from the migration." },
        { type = "del", a = 3, text = "Nothing here is referenced anymore." },
        { type = "del", a = 4, text = "Kept only until the next sweep." },
        { type = "del", a = 5, text = "Safe to remove." },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "title: Old scratch" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "del", "del", "del", "del", "del" } },
    { slug = "bridge-token", status = "error", adds = 2, dels = 2, net = 0, hasMeta = true, baselineAt = "2026-11-27T12:00:00Z",
      detail = "Mikiedi: publish refused: frontmatter slug does not match the page name",
      contentHunks = { dh(2, 2, {
        { type = "del", a = 2, text = "slug: bridge-token-old" },
        { type = "add", b = 2, text = "slug: bridge-token" },
        { type = "del", a = 4, text = "Renamed in the body but not the frontmatter." },
        { type = "add", b = 4, text = "Renamed everywhere but the frontmatter slug." },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "add", b = 1, text = "tags: [bridge]" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "del", "off", "del", "off" } },
    { slug = "weekend-plan", status = "changed", adds = 4, dels = 4, net = 0, hasMeta = false, baselineAt = "2026-12-01T18:00:00Z",
      contentHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "Saturday: errands, then the range." },
        { type = "add", b = 1, text = "Saturday: range first, errands after lunch." },
        { type = "del", a = 2, text = "Sunday: buffer, nothing planned." },
        { type = "add", b = 2, text = "Sunday: laundry and lab write-ups." },
        { type = "del", a = 3, text = "Groceries Friday night." },
        { type = "add", b = 3, text = "Groceries Saturday morning." },
        { type = "del", a = 4, text = "Call the bank Monday." },
        { type = "add", b = 4, text = "Call the bank Saturday afternoon." },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "del", "add", "del", "add", "del" } },
    -- v0.6.8 demo rows (Wyatt): more entries to test against — added pages,
    -- a second queued deletion, and CHANGED-metadata-UNCHANGED rows (a
    -- metadata tab with no accent dot).
    { slug = "range-log", status = "new", adds = 5, dels = 0, net = 5, hasMeta = false,
      contentHunks = { dh(0, 1, {
        { type = "add", b = 1, text = "# Range log" },
        { type = "add", b = 2, text = "12/06: 50 rounds, group tightened to 2.1in." },
        { type = "add", b = 3, text = "11/22: zeroing after the optic swap." },
        { type = "add", b = 4, text = "11/08: first session with the new mags." },
        { type = "add", b = 5, text = "Next: clean and lube before Saturday." },
      }) },
      metaHunks = {},
      contentTruncated = false, metaTruncated = false,
      pills = { "add", "add", "add", "add", "add" } },
    { slug = "sunday-buffer", status = "changed", adds = 3, dels = 1, net = 2, hasMeta = true, baselineAt = "2026-12-02T09:00:00Z",
      contentHunks = { dh(4, 4, {
        { type = "del", a = 4, text = "Sunday is open." },
        { type = "add", b = 4, text = "Sunday is the buffer — never a plan." },
        { type = "add", b = 5, text = "Overflow work lands here first." },
        { type = "add", b = 6, text = "If the buffer empties, it stays empty." },
        { type = "ctx", a = 7, b = 7, text = "Rhythm: front-load Wed/Fri." },
      }) },
      -- Frontmatter present and UNCHANGED: the Metadata tab shows, but with
      -- no accent dot — the dot only marks actual frontmatter edits.
      metaHunks = { dh(1, 1, {
        { type = "ctx", a = 1, b = 1, text = "title: Sunday buffer" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "add", "add", "off", "off", "off" } },
    { slug = "stale-checklist", status = "deleted", adds = 0, dels = 4, net = -4, hasMeta = true, baselineAt = "2026-11-22T14:00:00Z",
      detail = "Deleted from this space but still in Cadet memory. Publishing carries the deletion (CAS-guarded; Cadet's current copy is snapshotted first).",
      contentHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "# Stale checklist" },
        { type = "del", a = 2, text = "Superseded by the fleet sweep." },
        { type = "del", a = 3, text = "- old weekly disk check" },
        { type = "del", a = 4, text = "- old backup rotation notes" },
      }) },
      metaHunks = { dh(1, 1, {
        { type = "del", a = 1, text = "tags: [checklist]" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "del", "del", "del", "del", "del" } },
    { slug = "sync-drift", status = "error", adds = 1, dels = 1, net = 0, hasMeta = true, baselineAt = "2026-11-30T11:00:00Z",
      detail = "Mikiedi: validate failed: frontmatter tags must be a YAML list (one entry per '- item' line)",
      contentHunks = { dh(3, 3, {
        { type = "del", a = 3, text = "status: old" },
        { type = "add", b = 3, text = "status: current" },
        { type = "ctx", a = 4, b = 4, text = "note: awaiting a clean publish" },
      }) },
      -- Frontmatter present, error came from the BODY: the metadata tab has
      -- no dot because the frontmatter itself is untouched.
      metaHunks = { dh(1, 1, {
        { type = "ctx", a = 1, b = 1, text = "title: Sync drift" },
      }) },
      contentTruncated = false, metaTruncated = false,
      pills = { "off", "del", "add", "off", "off" } },
  }
  payload.recents = {}
  return payload
end

-- Which slot the panel currently occupies in THIS client (nil = closed). Lets
-- the top-bar button toggle like native sidebar buttons: press again to close.
mikiedi.panel_open = nil
-- True while a native pane covers the open panel (pushed by the parent
-- arbitration script); lets Show panel bring Mikiedi back on top.
mikiedi.panel_stacked = nil
-- Per-slot map, pushed by the parent arbitration script: true while a native
-- pane EXISTS in that slot (on top or hidden under us). Lua must never call
-- editor.hidePanel on a covered slot — on SB 3.0 hidePanel destroys BOTH
-- panes sharing the slot, which killed user sidebars (the v0.5.4 freak-out).
mikiedi.panel_covered = {}

mikiedi.hide_all = function()
  for _, s in ipairs({ "lhs", "rhs" }) do
    pcall(editor.hidePanel, s)
  end
end

-- Cache of the last rendered payload: a dock move re-renders from this instead
-- of re-running every bridge round-trip. Refreshes invalidate it.
mikiedi.last_payload = nil

mikiedi.panel_build = function(slot, opts)
  local ok, err = pcall(function()
    slot = slot or "rhs"
    local closing = type(opts) == "table" and opts.closing == true
    local payload
    if mikiedi.last_payload then
      payload = mikiedi.last_payload
    else
      payload = mikiedi.panel_payload()
      mikiedi.last_payload = payload
    end
    -- A dock move re-renders from this cache: sync its dock field to the
    -- slot we're actually building, or the panel's dock menu marks the old
    -- placement as selected (purely visual, but confusing).
    if type(payload.settings) == "table" then payload.settings.dock = slot end
    local data = mikiedi.json(payload)
    local mode = mikiedi.panel_modes[slot] or "0 0 340px"
    -- Remembered sidebar width (set by the drag resizer, "Mikiedi.dock_width").
    if slot == "lhs" or slot == "rhs" then
      local okW, w = pcall(config.get, "mikiedi.dock_width")
      if okW and type(w) == "number" and w >= 200 and w <= 640 then
        mode = "0 0 " .. math.floor(w) .. "px"
      end
    end

    -- No theme sampling here: the panel script samples the parent client's
    -- theme variables itself at boot (same-origin srcdoc) and refreshes on
    -- theme change; the client also pushes full theme CSS on change.
    local themeVars = ""

    local html = "<style>" .. themeVars .. [[
/* Uses SilverBullet theme variables; the #sb-theme container below is where
   the client injects the active theme's CSS into this panel iframe. */
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; }
#mikiedi-root { position: relative; display: flex; flex-direction: column; height: 100%; font-family: var(--ui-font, sans-serif); font-size: 13px; color: var(--root-color, inherit); background: var(--panel-background-color, var(--root-background-color, transparent)); }
/* v0.6.4: the hidden attribute must always win. The duplicated pager row
   carries .mk-draft-foot { display:flex }, which outranked the browser's
   built-in [hidden] rule, so the row showed permanently no matter what the
   visibility logic decided (v0.6.2 item regressed). */
#mikiedi-root [hidden] { display: none !important; }
.mk-icon, .mk-textbtn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; background: none; border: none; color: var(--subtle-color, #777); border-radius: 4px; cursor: pointer; font-family: inherit; font-size: 12px; padding: 0; }
.mk-icon { width: 24px; height: 24px; flex: 0 0 auto; }
.mk-icon:hover, .mk-textbtn:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
.mk-icon svg { width: 15px; height: 15px; display: block; }
.mk-icon.spinning svg { animation: mk-spin 0.9s linear infinite; }
.mk-icon.spinning { pointer-events: none; opacity: 0.7; }
@keyframes mk-spin { to { transform: rotate(-360deg); } }

.mk-top { display: flex; align-items: center; justify-content: space-between; padding: 7px 8px 7px 12px; flex: 0 0 auto; }
.mk-title { display: flex; align-items: baseline; gap: 6px; cursor: pointer; user-select: none; }
.mk-title .mk-name { color: var(--root-color, inherit); font-weight: 600; font-size: 13.5px; }
.mk-title .mk-version { color: var(--meta-color, #999); font-size: 11px; position: relative; text-decoration: underline dotted; text-decoration-color: var(--meta-color, #999); text-underline-offset: 2px; }
.mk-title .mk-version:hover { color: var(--root-color, inherit); }
.mk-dot { position: absolute; top: -3px; right: -6px; width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
/* The refresh button's bridge-error dot matches the version update dot (7px);
   it carries no count, unlike the conflicts counter badge (14px). Anchored
   INSIDE the button, overlapping the 16px icon's top-right corner — outside
   offsets put it in the gap between the refresh and settings buttons. */
.mk-errdot { position: absolute; top: 2px; right: 2px; width: 7px; height: 7px; border-radius: 50%; display: inline-block; pointer-events: none; }
.mk-errdot[hidden] { display: none; }
.mk-top-actions { display: flex; align-items: center; gap: 2px; }

.mk-body { flex: 1 1 auto; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; padding: 8px 8px 8px; min-height: 0; }
.mk-screen { display: flex; flex-direction: column; gap: 8px; flex: 1 1 auto; min-height: 0; overflow-y: auto; background: var(--root-background-color, #fff); border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-lg, 10px); padding: 10px 12px; }
/* Draft screen grows with its content: the panel body scrolls, so "show 50
   items" is actually viewable — the Changes box is as large as it needs. */
#mk-screen-draft { flex: 0 0 auto; overflow: visible; }
.mk-body::-webkit-scrollbar { width: 12px; background: transparent; }
.mk-body::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--subtle-color, #999) 40%, transparent); border-radius: 6px; border: 3px solid transparent; background-clip: padding-box; }
.mk-body::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--subtle-color, #999) 60%, transparent); background-clip: padding-box; }
.mk-body::-webkit-scrollbar-track { background: transparent; }
.mk-screen[hidden] { display: none; }
/* Scrollbars sit INSIDE the rounded corner box, so the default opaque
   track + arrow buttons square off the right corners. Restyle them: hide
   the arrow buttons, make the track transparent (the corner curve shows
   through) and float an inset rounded thumb clear of the curve. */
.mk-screen::-webkit-scrollbar, .mk-log::-webkit-scrollbar, .mk-rows::-webkit-scrollbar, .mk-diff::-webkit-scrollbar, .mk-popup-content::-webkit-scrollbar { width: 12px; height: 12px; background: transparent; }
.mk-screen::-webkit-scrollbar-thumb, .mk-log::-webkit-scrollbar-thumb, .mk-rows::-webkit-scrollbar-thumb, .mk-diff::-webkit-scrollbar-thumb, .mk-popup-content::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--subtle-color, #999) 40%, transparent); border-radius: 6px; border: 3px solid transparent; background-clip: padding-box; }
.mk-screen::-webkit-scrollbar-thumb:hover, .mk-log::-webkit-scrollbar-thumb:hover, .mk-rows::-webkit-scrollbar-thumb:hover, .mk-diff::-webkit-scrollbar-thumb:hover, .mk-popup-content::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--subtle-color, #999) 60%, transparent); background-clip: padding-box; }
.mk-screen::-webkit-scrollbar-track, .mk-log::-webkit-scrollbar-track, .mk-rows::-webkit-scrollbar-track, .mk-diff::-webkit-scrollbar-track, .mk-popup-content::-webkit-scrollbar-track, .mk-screen::-webkit-scrollbar-track-piece, .mk-log::-webkit-scrollbar-track-piece, .mk-rows::-webkit-scrollbar-track-piece, .mk-diff::-webkit-scrollbar-track-piece, .mk-popup-content::-webkit-scrollbar-track-piece, .mk-screen::-webkit-scrollbar-corner, .mk-log::-webkit-scrollbar-corner, .mk-rows::-webkit-scrollbar-corner, .mk-diff::-webkit-scrollbar-corner, .mk-popup-content::-webkit-scrollbar-corner { background: transparent; }
.mk-screen::-webkit-scrollbar-button, .mk-log::-webkit-scrollbar-button, .mk-rows::-webkit-scrollbar-button, .mk-diff::-webkit-scrollbar-button, .mk-popup-content::-webkit-scrollbar-button { display: none; height: 0; width: 0; }

.mk-tabbar { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 2px 8px 2px 4px; border-bottom: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); min-height: 36px; }
.mk-tabbar-left, .mk-tabbar-right { display: flex; align-items: center; gap: 2px; }
.mk-tabs { display: inline-flex; flex-wrap: nowrap; gap: 2px; padding: 2px; border-radius: var(--ui-radius-pill, 999px); background: var(--ui-accent-muted-soft-color, var(--tone-accent-soft, rgba(0,89,184,.08))); margin-left: 6px; }
.mk-tab { display: flex; align-items: center; justify-content: center; position: relative; background: transparent; border: none; color: var(--subtle-color, #777); font-family: inherit; font-size: 13px; line-height: 16px; font-weight: 500; white-space: nowrap; padding: 3px 11px; border-radius: var(--ui-radius-pill, 999px); cursor: pointer; }
.mk-tab:hover { color: var(--root-color, inherit); }
.mk-tab.active { background: var(--root-background-color, #fff); color: var(--ui-accent-text-color, var(--root-color, inherit)); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.mk-tabbar-right .mk-textbtn { display: flex; align-items: center; justify-content: center; padding: 3px 11px; border-radius: var(--ui-radius-pill, 999px); font-size: 13px; line-height: 16px; font-weight: 500; color: var(--subtle-color, #777); }
.mk-tabbar-right .mk-textbtn.active { background: var(--root-background-color, #fff); color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.mk-top-actions .mk-icon.active, .mk-tabbar-left .mk-icon.active { color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); }
.mk-title .mk-version.active { color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); text-decoration-color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); }
/* Notification banner: one at a time, priority-sorted, between tabs and
   content. Edge-to-edge plain rectangle (no rounded container), with a
   'highlighter' background tint per tone so it's easy on the eyes; text
   stays the theme's own color and stays readable in light and dark. */
.mk-banner { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; padding: 5px 6px 5px 12px; font-size: 12px; line-height: 1.45; cursor: pointer; }
.mk-banner[hidden] { display: none; }
.mk-banner .mk-banner-text { flex: 1 1 auto; min-width: 0; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; }
.mk-banner .mk-banner-text a { color: inherit; text-decoration: underline; }
.mk-banner .mk-banner-more { flex: 0 0 auto; padding: 0 5px; border-radius: 8px; background: rgba(0,0,0,.14); color: inherit; font-size: 10px; line-height: 15px; box-sizing: border-box; }
.mk-banner .mk-banner-morebtn { flex: 0 0 auto; border: 0; background: rgba(0,0,0,.14); color: inherit; font-family: inherit; font-size: 10.5px; font-weight: 600; line-height: 16px; padding: 0 8px; border-radius: 8px; cursor: pointer; }
.mk-banner .mk-banner-morebtn:hover { background: rgba(0,0,0,.22); }
.mk-banner .mk-banner-close { flex: 0 0 auto; width: 20px; height: 20px; border: 0; background: transparent; color: inherit; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; padding: 0; }
.mk-banner .mk-banner-close:hover { background: rgba(0,0,0,.14); }
/* Regular notices get the same highlighter treatment as warn/crit: a tint
   of the accent color mixed over the background, not the stock muted tone. */
.mk-banner.tone-info { background: color-mix(in srgb, var(--ui-accent-color, var(--tone-accent, #0059b8)) 15%, var(--root-background-color, #fff)); color: var(--root-color, inherit); }
.mk-banner.tone-warn { background: var(--mk-warn, #FFD800); color: #000; background: color-mix(in srgb, var(--mk-warn, #FFD800) 35%, var(--root-background-color, #fff)); color: var(--root-color, inherit); }
.mk-banner.tone-crit { background: var(--mk-crit, #FF0000); color: #fff; background: color-mix(in srgb, var(--mk-crit, #FF0000) 28%, var(--root-background-color, #fff)); color: var(--root-color, inherit); }
/* "More" popup: dims the whole sidebar, then a rounded box at 75% width /
   up to 75% height (content scrolls past that), close icon upper-right and
   an accent OK button bottom-right. */
.mk-popup { position: absolute; inset: 0; z-index: 100; }
.mk-popup[hidden] { display: none; }
.mk-popup-backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.45); }
.mk-popup-box { position: absolute; left: 12.5%; right: 12.5%; top: 12.5%; max-height: 75%; background: var(--root-background-color, #fff); color: var(--root-color, inherit); border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-lg, 10px); box-shadow: 0 8px 30px rgba(0,0,0,.25); display: flex; flex-direction: column; padding: 0 0 12px 0; box-sizing: border-box; }
/* Close button lives in its own header row so the scrollbar can never
   slide underneath it (it used to be absolutely positioned over the
   scrolling content). */
.mk-popup-head { flex: 0 0 auto; display: flex; justify-content: flex-end; padding: 8px 10px 2px 14px; }
.mk-popup-close { position: static; width: 24px; height: 24px; border: 0; background: transparent; color: var(--subtle-color, #777); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; padding: 0; }
.mk-popup-close:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
.mk-popup-content { flex: 1 1 auto; min-height: 0; overflow-y: auto; font-size: 12.5px; line-height: 1.55; padding: 0 14px 4px 14px; overflow-wrap: break-word; }
.mk-popup-content a { color: var(--link-color, #0059b8); }
.mk-popup-foot { flex: 0 0 auto; display: flex; justify-content: flex-end; gap: 8px; padding: 10px 14px 0 14px; }
.mk-popup-foot button { background: var(--subtle-background-color, rgba(128,128,128,.15)); color: var(--root-color, inherit); border: none; font-family: inherit; font-size: 12px; font-weight: 600; padding: 6px 22px; border-radius: var(--ui-radius-pill, 999px); cursor: pointer; }
.mk-popup-foot button:hover { filter: brightness(1.08); }
.mk-foot-primary { background: var(--primary-button-background-color, var(--ui-accent-color, var(--tone-accent, #0059b8))) !important; color: var(--primary-button-color, #fff) !important; }
/* Notification dot tones: accent normally, school-bus yellow for warns, exact red for critical. */
#mikiedi-root { --mk-warn: #FFD800; --mk-crit: #FF0000; }
.mk-dot, .mk-badge-dot, .mk-errdot { background: var(--ui-accent-color, var(--tone-accent, #0059b8)); }
.mk-dot.warn, .mk-badge-dot.warn, .mk-errdot.warn { background: var(--mk-warn); color: #000; }
.mk-dot.crit, .mk-badge-dot.crit, .mk-errdot.crit { background: var(--mk-crit); color: #fff; }
.mk-tabbar-right .mk-textbtn:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
/* Corner notification badge (update dot, error dot, conflicts count) */
.mk-badge-dot { position: absolute; top: -3px; right: -3px; min-width: 14px; height: 14px; border-radius: 8px; color: #fff; font-size: 9px; line-height: 14px; padding: 0 3px; font-weight: 600; box-sizing: border-box; text-align: center; pointer-events: none; }
.mk-icon, .mk-tab, .mk-version { position: relative; }

.mk-dockmenu { position: absolute; top: 34px; right: 6px; z-index: 50; background: var(--modal-background-color, #fff); border: 1px solid var(--modal-border-color, #ccc); border-radius: 4px; box-shadow: 0 4px 16px rgba(0,0,0,.08); padding: 4px; display: flex; flex-direction: column; min-width: 180px; }
.mk-dockmenu[hidden] { display: none; }
.mk-dockmenu button { display: flex; align-items: center; gap: 8px; width: 100%; background: transparent; border: none; color: var(--modal-color, var(--root-color, inherit)); font-family: var(--ui-font, inherit); font-size: 14px; text-align: left; padding: 6px 8px; border-radius: 4px; cursor: pointer; }
.mk-dockmenu button:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); }
.mk-dockmenu button.active { background: transparent; box-shadow: inset 3px 0 var(--ui-accent-color, var(--tone-accent, #0059b8)); border-radius: 0; }
.mk-dockmenu svg { width: 15px; height: 15px; color: var(--subtle-color, #777); flex: 0 0 auto; }

.mk-sect { font-weight: 600; font-size: 12.5px; margin: 0; }
.mk-note { color: var(--meta-color, #999); font-size: 11.5px; line-height: 1.45; }
.mk-btns { display: flex; gap: 4px; }
.mk-btns button, .mk-form button, .mk-conflict button { background: var(--button-background-color, #eee); border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); color: var(--button-color, inherit); font-family: inherit; font-size: 12px; padding: 4px 10px; border-radius: 4px; cursor: pointer; }
.mk-btns button:hover, .mk-form button:hover, .mk-conflict button:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); }
.mk-btns button:disabled, .mk-conflict button:disabled { opacity: 0.4; cursor: default; }
.mk-primary { background: var(--primary-button-background-color, #0059b8) !important; color: var(--primary-button-color, #fff) !important; border-color: transparent !important; }

.mk-log { max-height: 220px; overflow-y: auto; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 6px; }
.mk-log table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.mk-log td { padding: 3px 6px; border-bottom: 1px solid var(--panel-border-color, rgba(128,128,128,.15)); vertical-align: top; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-log td:nth-child(1) { width: 86px; }
.mk-log td:nth-child(2) { width: 56px; }
.mk-log td:nth-child(4) { width: 66px; }
.mk-log tr[data-slug] { cursor: pointer; }
.mk-log tr[data-slug]:hover td { background: var(--subtle-background-color, rgba(128,128,128,.08)); }
.out-published, .out-created, .out-resolved { color: var(--tone-success); }
.out-unchanged, .out-nochange { color: var(--meta-subtle-color, var(--subtle-color)); }
.out-deleted, .out-conflict, .out-stale-editor, .out-adopt-required, .out-refresh-required { color: var(--tone-warning); }
.out-conflict { font-weight: 600; }
.out-error, .out-refused { color: var(--tone-danger); font-weight: 600; }

.mk-rows { max-height: 150px; overflow-y: auto; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 6px; }
.mk-rows .mk-row { cursor: pointer; padding: 3px 8px; font-size: 11.5px; border-bottom: 1px solid var(--panel-border-color, rgba(128,128,128,.12)); }
.mk-rows .mk-row:hover { background: var(--subtle-background-color, rgba(128,128,128,.08)); }
.mk-current { color: var(--tone-success); font-weight: 600; }
.mk-diffselline { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--subtle-color, #777); }
.mk-diffselline select { background: var(--text-field-background-color, #fff); color: var(--root-color, inherit); border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 4px; font-family: inherit; font-size: 11.5px; padding: 2px 4px; max-width: 100%; flex: 1 1 auto; }
.mk-diff { font-family: var(--editor-monospace-font, monospace); font-size: 11px; max-height: 200px; overflow: auto; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 6px; }
.mk-diff .dl { white-space: pre-wrap; padding: 0 6px; }
.mk-diff .add { background: var(--tone-success-soft); color: var(--tone-success); }
.mk-diff .del { background: var(--tone-danger-soft); color: var(--tone-danger); }
.mk-diff .ctx { color: var(--meta-subtle-color, var(--subtle-color)); }
.mk-diff .hdr { color: var(--tone-info, var(--subtle-color)); padding: 1px 6px; border-top: 1px solid var(--panel-border-color, rgba(128,128,128,.15)); background: var(--subtle-background-color); }

/* --- v0.6 Draft tab -------------------------------------------------------- */
.mk-draft-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; row-gap: 2px; flex-wrap: wrap; margin: 2px 0 2px; }
/* v0.6.5: the filter is a third narrower, and when the panel gets thin the
   whole label+box group wraps to its own line under the title instead of the
   label being clipped at the panel edge (the Changes title truncates first
   on line one, the search stays usable on line two). */
.mk-draft-title { font-weight: 600; font-size: 14px; color: var(--root-color, inherit); flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mk-draft-filterwrap { display: inline-flex; align-items: center; gap: 6px; flex: 0 1 auto; min-width: 0; justify-content: flex-end; margin-left: auto; }
.mk-draft-filterlabel { color: var(--subtle-color, #777); font-size: 12px; flex: 0 0 auto; }
.mk-draft-filter { flex: 1 1 auto; min-width: 100px; max-width: 213px; height: 24px; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); background: var(--root-background-color, #fff); color: var(--root-color, inherit); border-radius: var(--ui-radius-lg, 6px); padding: 0 8px; font-size: 12px; font-family: inherit; }
.mk-draft-filter:focus { outline: none; border-color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); }
.mk-draft-filter::placeholder { color: var(--meta-subtle-color, var(--subtle-color, #999)); }
.mk-draft-table { border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-lg, 6px); overflow: hidden; }
.mk-draft-row { display: flex; align-items: center; gap: 6px; padding: 0 6px; min-height: 26px; border-top: 1px solid var(--panel-border-color, rgba(128,128,128,.15)); }
.mk-draft-row:first-child { border-top: none; }
.mk-draft-row.thead { min-height: 28px; color: var(--subtle-color, #777); font-size: 11.5px; gap: 8px; }
.mk-draft-row.current { background: color-mix(in srgb, var(--ui-accent-text-color, var(--tone-accent, #0059b8)) 16%, transparent); box-shadow: inset 3px 0 0 var(--ui-accent-text-color, var(--tone-accent, #0059b8)); }
/* v0.6.5: queued deletions are the row itself — struck-through grey title,
   lightly greyed-out row background, no separate status chip. */
.mk-draft-row.qdel { background: color-mix(in srgb, var(--subtle-color, #999) 7%, transparent); }
.mk-draft-row.qdel .mk-draft-name { text-decoration: line-through; color: var(--subtle-color, #999); }
.mk-draft-row.qdel .mk-draft-name:hover { text-decoration-color: var(--subtle-color, #999); }
.mk-draft-check { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; user-select: none; flex: 0 0 auto; }
.mk-draft-check input { accent-color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); margin: 0; }
.mk-draft-name { flex: 1 1 auto; font-size: 12.5px; color: var(--root-color, inherit); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* v0.6.7 (Wyatt): pages created here but never published read bold, and
   created/queued rows carry a highlighter dot (+ green, − red) between the
   checkbox and the name. */
.mk-draft-row.mk-new .mk-draft-name { font-weight: 700; }
.mk-dotbadge { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; border-radius: 50%; flex: 0 0 auto; font-size: 11px; font-weight: 700; line-height: 1; }
.mk-dotbadge.add { background: var(--tone-success, #1a7f37); color: #fff; }
.mk-dotbadge.del { background: var(--mk-crit, #FF0000); color: #fff; }
.mk-draft-name:hover { text-decoration: underline; text-decoration-color: var(--subtle-color, #999); }
.mk-draft-selinfo { color: var(--meta-color, #999); font-size: 11px; }
.mk-chip { display: inline-flex; align-items: center; gap: 3px; font-size: 10px; font-weight: 600; border-radius: var(--ui-radius-pill, 999px); padding: 1px 7px; cursor: pointer; flex: 0 0 auto; border: 1px solid transparent; }
.mk-chip.conflict { background: color-mix(in srgb, var(--mk-warn, #FFD800) 22%, transparent); color: var(--root-color, inherit); border-color: color-mix(in srgb, var(--mk-warn, #FFD800) 55%, transparent); }
.mk-chip.error { background: color-mix(in srgb, var(--mk-crit, #FF0000) 12%, transparent); color: var(--mk-crit, #FF0000); border-color: color-mix(in srgb, var(--mk-crit, #FF0000) 40%, transparent); }
.mk-chip.new { background: color-mix(in srgb, var(--tone-info, #0059b8) 14%, transparent); color: var(--tone-info, var(--tone-accent, #0059b8)); border-color: color-mix(in srgb, var(--tone-info, #0059b8) 30%, transparent); }
.mk-chip svg { width: 9px; height: 9px; flex: 0 0 auto; }
.mk-draft-tail { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; align-self: stretch; }
.mk-draft-row .mk-icon { width: 18px; height: 20px; }
.mk-draft-row .mk-icon.mk-ebtn { align-self: stretch; width: 22px; height: auto; margin: 0 -6px 0 -4px; border-radius: 0; justify-content: center; }
.mk-ebtn:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
/* v0.6.5: the change-map box is rectangular (the old full-pill radius made
   its corners fight the row's pill chips), sized to sit vertically between
   the row icons (20px) and the status chips (16px) instead of stretching
   with the row, and slightly smaller overall with the pills keeping their
   proportions. */
.mk-ledbox { display: inline-flex; flex-direction: row; align-items: center; justify-content: center; gap: 2px; flex: 0 0 auto; align-self: center; box-sizing: border-box; height: 18px; padding: 2px 3px; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 4px; background: var(--subtle-background-color, rgba(128,128,128,.05)); }
.mk-led { width: 4px; flex: 0 0 4px; height: 11px; border-radius: 2px; background: rgba(128,128,128,.28); }
.mk-led.add { background: var(--tone-success, #1a7f37); }
.mk-led.del { background: var(--mk-crit, #FF0000); }
.mk-led.off { background: rgba(128,128,128,.22); }
.mk-mini { display: inline-flex; align-items: center; gap: 4px; background: none; border: none; color: var(--subtle-color, #777); font-family: inherit; font-size: 11px; cursor: pointer; padding: 2px 6px; border-radius: 4px; flex: 0 0 auto; }
.mk-mini svg { width: 13px; height: 13px; }
.mk-mini:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
.mk-draft-toggles { display: inline-flex; align-items: center; gap: 2px; }
.mk-rvbtn { color: var(--subtle-color, #777); margin-left: 0; }
.mk-rvbtn:hover { color: var(--mk-crit, #FF0000); }
.mk-draft-diffwrap { flex: 1 1 100%; padding: 2px 4px 4px 22px; cursor: default; }
.mk-draft-sumline { display: flex; justify-content: flex-end; align-items: center; gap: 8px; font-size: 11px; padding: 1px 2px 3px; color: var(--subtle-color, #777); }
.mk-draft-sum .mk-pos { color: var(--tone-success, #1a7f37); font-weight: 600; }
.mk-draft-sum .mk-neg { color: var(--mk-crit, #FF0000); font-weight: 600; }
.mk-diff2 { font-family: var(--editor-monospace-font, monospace); font-size: 11px; height: 150px; min-height: 40px; overflow: auto; resize: vertical; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-lg, 6px); background: var(--root-background-color, transparent); position: relative; }
.mk-diff2 .dl2 { display: flex; align-items: baseline; }
.mk-diff2 .sg { flex: 0 0 14px; text-align: center; }
.mk-diff2 .tx { flex: 1 1 auto; white-space: pre-wrap; word-break: break-word; padding-right: 8px; }
.mk-diff2 .ln { flex: 0 0 auto; color: var(--meta-color, #999); font-size: 10px; padding-left: 8px; text-align: right; user-select: none; }
.mk-diff2 .add { background: var(--tone-success-soft, rgba(26,127,55,.12)); color: var(--tone-success, #1a7f37); }
.mk-diff2 .del { background: color-mix(in srgb, var(--mk-crit, #FF0000) 10%, transparent); color: var(--mk-crit, #FF0000); }
.mk-diff2 .ctx { color: var(--meta-subtle-color, var(--subtle-color)); }
.mk-diff2 .empty { color: var(--meta-color, #999); padding: 6px; }
.mk-diff-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 4px; }
.mk-seg { display: inline-flex; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-pill, 999px); padding: 1px; gap: 1px; background: var(--subtle-background-color, rgba(128,128,128,.06)); }
.mk-seg button { position: relative; background: transparent; border: none; color: var(--subtle-color, #777); font-family: inherit; font-size: 10.5px; font-weight: 500; padding: 2px 9px; border-radius: var(--ui-radius-pill, 999px); cursor: pointer; }
.mk-seg button .mk-dot { top: -2px; right: 0; }
.mk-seg button.active { background: var(--root-background-color, #fff); color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.mk-draft-only { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; font-size: 11px; color: var(--subtle-color, #777); cursor: pointer; user-select: none; }
.mk-draft-only input { accent-color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); margin: 0; }
.mk-draft-foot { display: flex; justify-content: space-between; align-items: center; margin: 2px 2px; font-size: 11.5px; color: var(--subtle-color, #777); }
.mk-draft-foot-dup { margin: 0 2px 2px; }
.mk-draft-size { width: 34px; height: 20px; text-align: center; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-pill, 999px); background: var(--root-background-color, #fff); color: var(--root-color, inherit); font-size: 11.5px; font-family: inherit; }
.mk-draft-size:focus { outline: none; border-color: var(--ui-accent-text-color, var(--tone-accent, #0059b8)); }
.mk-draft-pager { display: inline-flex; align-items: center; gap: 4px; }
.mk-draft-pager .mk-icon { width: 20px; height: 20px; }
.mk-draft-pagepill { min-width: 22px; text-align: center; border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-pill, 999px); padding: 1px 7px; color: var(--root-color, inherit); }
.mk-draft-btns { display: flex; justify-content: flex-end; gap: 8px; margin: 1px 0 6px; }
.mk-btn { border: none; font-family: inherit; font-size: 12px; font-weight: 600; padding: 5px 16px; border-radius: var(--ui-radius-pill, 999px); cursor: pointer; background: var(--subtle-background-color, rgba(128,128,128,.15)); color: var(--root-color, inherit); }
.mk-btn:hover { filter: brightness(1.06); }
.mk-btn:disabled { opacity: .45; cursor: default; }
.mk-btn:disabled:hover { filter: none; }
.mk-btn-primary { background: var(--primary-button-background-color, var(--ui-accent-color, var(--tone-accent, #0059b8))); color: var(--primary-button-color, #fff); }
.mk-draft-sect { font-weight: 600; font-size: 14px; color: var(--root-color, inherit); margin: 4px 0 2px; }
#mk-screen-draft .mk-draft-sect { border-top: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); margin-top: 10px; padding-top: 8px; }
.mk-recents { border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: var(--ui-radius-lg, 6px); min-height: 90px; padding: 8px; }
.mk-foot-danger { background: var(--tone-danger, var(--mk-crit, #FF0000)) !important; color: #fff !important; }
.mk-conflict.flash { outline: 2px solid var(--ui-accent-text-color, var(--tone-accent, #0059b8)); outline-offset: 2px; }

.mk-conflict { border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 6px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.mk-conflict .mk-conflict-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.mk-conflict .mk-conflict-slug { font-weight: 600; cursor: pointer; color: var(--link-color, #0059b8); }
.mk-conflict .mk-conflict-at { color: var(--meta-color, #999); font-size: 11px; }
.mk-conflict .mk-btns { justify-content: flex-end; }

.mk-form { display: flex; flex-direction: column; gap: 10px; }
.mk-field { display: flex; flex-direction: column; gap: 3px; }
.mk-field label { font-size: 11.5px; color: var(--subtle-color, #777); font-weight: 600; }
.mk-field input[type=text], .mk-field input[type=password], .mk-field select, .mk-field textarea { background: var(--text-field-background-color, #fff); color: var(--root-color, inherit); border: 1px solid var(--panel-border-color, rgba(128,128,128,.25)); border-radius: 4px; font-family: inherit; font-size: 12px; padding: 5px 7px; width: 100%; }
.mk-field input:focus, .mk-field select:focus, .mk-field textarea:focus { outline: 1px solid var(--tone-accent, #0059b8); border-color: var(--tone-accent, #0059b8); }
.mk-field .mk-hint { font-size: 10.5px; color: var(--meta-color, #999); }
.mk-row3 { display: flex; gap: 6px; align-items: center; }
.mk-row3 input[type=number] { width: 70px; }
.mk-check { display: flex; align-items: center; gap: 6px; font-size: 12px; }

.mk-help { font-size: 12px; line-height: 1.55; display: flex; flex-direction: column; gap: 8px; }
.mk-help h3 { margin: 0; font-size: 12.5px; }
.mk-help ul { margin: 0; padding-left: 18px; }
.mk-help code { background: var(--subtle-background-color, rgba(128,128,128,.1)); border-radius: 3px; padding: 0 3px; font-family: var(--editor-monospace-font, monospace); font-size: 11px; }
.mk-help a { color: var(--link-color, #0059b8); }

.mk-releases { display: flex; flex-direction: column; gap: 8px; }
.mk-release { border: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); border-radius: 6px; padding: 8px; }
.mk-release .mk-release-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.mk-release .mk-tag { font-weight: 700; color: var(--tone-accent, #0059b8); }
.mk-release .mk-when { color: var(--meta-color, #999); font-size: 11px; }
.mk-release .mk-badge { font-size: 10px; font-weight: 600; border-radius: 8px; padding: 1px 7px; }
.mk-release .mk-badge.current { background: var(--tone-success-soft); color: var(--tone-success); }
.mk-release .mk-badge.latest { background: var(--tone-accent-soft, rgba(0,89,184,.12)); color: var(--tone-accent); }
.mk-release pre { white-space: pre-wrap; font-family: var(--editor-monospace-font, monospace); font-size: 11px; margin: 4px 0 0 0; color: var(--root-color, inherit); }
.mk-badge-plain { color: var(--meta-color, #999); }
</style>
<div id="sb-theme" hidden></div>
<div id="mikiedi-root">
  <div class="mk-top">
    <div class="mk-title" id="mk-ver" title="Version — click for changelog">
      <span class="mk-name">Mikiedi</span><span class="mk-version" id="mk-version"></span>
    </div>
    <div class="mk-top-actions" style="position:relative;">
      <button class="mk-icon" data-act="dock" id="mk-dock" title="Dock panel — left or right sidebar"></button>
      <button class="mk-icon" data-act="close" title="Close panel"></button>
      <div class="mk-dockmenu" id="mk-dockmenu" hidden></div>
    </div>
  </div>
  <div class="mk-tabbar">
    <div class="mk-tabbar-left">
      <button class="mk-icon" id="mk-refresh" title="Refresh — re-fetch log, versions and conflicts"></button>
      <button class="mk-icon" data-act="settings" id="mk-gear" title="Settings"></button>
      <div class="mk-tabs">
        <button class="mk-tab active" data-tab="draft">Draft</button>
        <button class="mk-tab" data-tab="history">History</button>
        <button class="mk-tab" data-tab="conflicts">Conflicts<span class="mk-badge-dot" id="mk-confcount" hidden></span></button>
      </div>
    </div>
    <div class="mk-tabbar-right">
      <button class="mk-icon" data-act="issues" title="Report an issue on GitHub"></button>
      <button class="mk-icon" data-act="repo" title="Mikiedi repository on GitHub"></button>
      <button class="mk-textbtn" data-act="help" title="Help and guide">Help</button>
    </div>
  </div>
  <div class="mk-banner" id="mk-banner" hidden>
    <span class="mk-banner-text" id="mk-banner-text"></span>
    <button class="mk-banner-morebtn" id="mk-banner-morebtn" hidden>More</button>
    <span class="mk-banner-more" id="mk-banner-more" hidden></span>
    <button class="mk-banner-close" id="mk-banner-close" title="Dismiss notification" aria-label="Dismiss notification"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
  </div>
  <div class="mk-popup" id="mk-popup" hidden>
    <div class="mk-popup-backdrop" id="mk-popup-backdrop"></div>
    <div class="mk-popup-box" role="dialog" aria-modal="true">
      <div class="mk-popup-head"><button class="mk-popup-close" id="mk-popup-close" title="Close" aria-label="Close"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
      <div class="mk-popup-content" id="mk-popup-content"></div>
      <div class="mk-popup-foot"><button id="mk-popup-ok">OK</button></div>
    </div>
  </div>
  <div class="mk-body">
    <section class="mk-screen" id="mk-screen-draft" hidden>
      <div class="mk-draft-head">
        <span class="mk-draft-title">Queue</span>
        <span class="mk-draft-filterwrap"><span class="mk-draft-filterlabel">Filter</span><input class="mk-draft-filter" id="mk-draft-filter" type="text" placeholder="Page" spellcheck="false" autocomplete="off"></span>
      </div>
      <div class="mk-draft-foot mk-draft-foot-dup" id="mk-draft-foot-dup" hidden>
        <span class="mk-draft-count">Show <input id="mk-draft-size-dup" class="mk-draft-size" type="text" inputmode="numeric" value="10"> items</span>
        <span class="mk-draft-pager">
          <button class="mk-icon" id="mk-draft-prev-dup" title="Previous page"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>
          <span class="mk-draft-pagepill" id="mk-draft-pageno-dup">1</span>
          <button class="mk-icon" id="mk-draft-next-dup" title="Next page"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></button>
        </span>
      </div>
      <div class="mk-draft-table" id="mk-draft-list"></div>
      <div class="mk-draft-foot">
        <span class="mk-draft-count">Show <input id="mk-draft-size" class="mk-draft-size" type="text" inputmode="numeric" value="10"> items</span>
        <span class="mk-draft-pager">
          <button class="mk-icon" id="mk-draft-prev" title="Previous page"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>
          <span class="mk-draft-pagepill" id="mk-draft-pageno">1</span>
          <button class="mk-icon" id="mk-draft-next" title="Next page"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></button>
        </span>
      </div>
      <div class="mk-draft-btns">
        <button class="mk-btn" id="mk-draft-revert" disabled>Revert</button>
        <button class="mk-btn mk-btn-primary" id="mk-draft-publish" disabled>Publish</button>
      </div>
      <div class="mk-draft-sect">Recents</div>
      <div class="mk-recents" id="mk-recents"><div class="mk-note">Nothing here yet.</div></div>
    </section>
    <section class="mk-screen" id="mk-screen-history" hidden>
      <div class="mk-sect" id="mk-versions"></div>
      <div class="mk-btns" id="mk-undo"></div>
      <div class="mk-diffselline" id="mk-diffsel"></div>
      <div class="mk-diff" id="mk-diff"></div>
      <div class="mk-sect">Operation log</div>
      <div class="mk-log" id="mk-log"></div>
    </section>
    <section class="mk-screen" id="mk-screen-conflicts" hidden>
      <div class="mk-note">Conflicts happen when a page changed in Cadet memory since this space last saw it. Resolving either way preserves the other version in the conflict page (Mikiedi/Conflicts/&lt;slug&gt;).</div>
      <div id="mk-conflict-list" style="display:flex;flex-direction:column;gap:8px;"></div>
    </section>
    <section class="mk-screen" id="mk-screen-settings" hidden>
      <form class="mk-form" id="mk-form"></form>
    </section>
    <section class="mk-screen" id="mk-screen-help" hidden>
      <div class="mk-help">]] .. mikiedi.help_html() .. [[</div>
    </section>
    <section class="mk-screen" id="mk-screen-changelog" hidden>
      <div class="mk-note" id="mk-release-note"></div>
      <div class="mk-releases" id="mk-releases"></div>
    </section>
  </div>
</div>
<script id="mk-data" type="application/json">]] .. data .. [[</script>
]]

    -- Per-render nonce comment makes EVERY re-render's HTML unique. Without
    -- it a re-render whose HTML matches the mounted panel (demo off + same
    -- payload) is a no-op in the SB client: the iframe never rebuilds, so a
    -- take-back after the arbiter yielded (panel hidden by our style write,
    -- SB still showing the old config) left the panel invisible until a page
    -- reload (v0.5.11 wedge). Demo mode also relies on this to re-queue
    -- dismissed notices on every sidebar open.
    mikiedi._render_n = (mikiedi._render_n or 0) + 1
    html = html .. "<!-- mikiedi render " .. tostring(os.time()) .. "-" .. mikiedi._render_n .. " -->"
    -- Closing render: the panel script sees this marker on boot, hides only
    -- its own container (never editor.hidePanel — on SB 3.0 it destroys the
    -- native pane sharing the slot), restores the native pane we hid, and
    -- reports closed. Used whenever a native pane shares the slot.
    if closing then
      html = html .. "<div id=\"mk-close-now\" hidden></div>"
    end

    local script = (mikiedi_panel_script_a or "") .. (mikiedi_panel_script_b or "")

    return { html = html, script = script, mode = mode }
  end)
  if not ok then editor.alert("Mikiedi error: " .. tostring(err)); return nil end
  return err
end

-- Rendering: Lua showPanel, sidebars only. Bottom/modal docks were removed
-- in v0.5.5 — SB's modal displacement machinery deadlocked across dock
-- switches and reloads (session softlocks we could not fix from plugin
-- space), so left/right are the only placements now.
mikiedi.show_panel = function(slot, opts)
  -- Bottom/modal docks are gone (v0.5.5): SB's modal displacement machinery
  -- deadlocks across dock switches and reloads (session softlocks). A
  -- persisted bhs/modal dock setting normalizes to the right sidebar.
  if slot ~= "lhs" and slot ~= "rhs" then slot = "rhs" end
  local ok, err = pcall(function()
    local built = mikiedi.panel_build(slot, opts)
    if not built then return end
    editor.showPanel(slot, built.mode, built.html, built.script)
    local closing = type(opts) == "table" and opts.closing == true
    if closing then
      mikiedi.panel_open = nil
      mikiedi.panel_stacked = nil
    else
      mikiedi.panel_open = slot
      mikiedi.panel_stacked = nil
    end
  end)
  if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
end

-- Close per slot via a closing render: the panel script hides only its own
-- container and restores any native pane we hid (editor.hidePanel would
-- destroy BOTH panes sharing the slot on SB 3.0).
mikiedi.close_panel = function(slot)
  mikiedi.panel_open = nil
  mikiedi.panel_stacked = nil
  if slot == "lhs" or slot == "rhs" then
    mikiedi.show_panel(slot, { closing = true })
  end
end

command.define {
  name = "Mikiedi: Show panel",
  run = function(args)
    -- Explicit intent from JS callers that KNOW the DOM truth (super button,
    -- panel internals): [slot, "close"|"open"]. Beats any stale Lua state
    -- (config.persist reloads this env and wipes panel_open).
    local aslot, intent
    if type(args) == "table" then
      local a1 = args[1] or (args.arrayPart and args.arrayPart[1])
      local a2 = args[2] or (args.arrayPart and args.arrayPart[2])
      if a1 ~= nil and a1 ~= "" then aslot = tostring(a1) end
      if a2 ~= nil and a2 ~= "" then intent = tostring(a2) end
    end
    if intent == "close" then
      mikiedi.close_panel(aslot or mikiedi.panel_open or "rhs")
      return true
    end
    if intent == "open" then
      local slot = aslot
      if not slot then
        local ok, dock = pcall(config.get, "mikiedi.dock", "rhs")
        slot = (ok and type(dock) == "string" and dock ~= "") and dock or "rhs"
      end
      if slot ~= "lhs" and slot ~= "rhs" then slot = "rhs" end
      mikiedi.show_panel(slot)
      return true
    end
    -- Native-sidebar toggle (top-bar M button, no DOM knowledge). While the
    -- native pane is ON TOP ("stacked"), pressing again brings Mikiedi back
    -- on top instead of closing.
    if mikiedi.panel_open then
      local slot = mikiedi.panel_open
      if mikiedi.panel_stacked then
        mikiedi.panel_stacked = nil
        -- Re-render: the parent arbitration script gives the freshest
        -- panel the slot, hiding (not closing) the native pane below.
        mikiedi.show_panel(slot)
        return true
      end
      -- Panel is on top (or alone): pressing again closes it (marker close,
      -- never editor.hidePanel — it destroys BOTH panes sharing a slot).
      mikiedi.close_panel(slot)
      return true
    end
    local ok, dock = pcall(config.get, "mikiedi.dock", "rhs")
    local slot = (ok and type(dock) == "string" and dock ~= "") and dock or "rhs"
    if slot ~= "lhs" and slot ~= "rhs" then slot = "rhs" end
    mikiedi.show_panel(slot)
    return true
  end,
}

command.define {
  name = "Mikiedi: Hide panel",
  hide = true,
  run = function()
    local slot = mikiedi.panel_open
    mikiedi.panel_stacked = nil
    mikiedi.panel_open = nil
    if slot then mikiedi.close_panel(slot) end
    return true
  end,
}

command.define {
  name = "Mikiedi: Toggle demo data",
  run = function()
    local cur = mikiedi.demo_on()
    pcall(config.persist, "mikiedi.demo", not cur)
    mikiedi.last_payload = nil
    editor.flashNotification("Mikiedi demo data " .. (cur and "OFF" or "ON")
      .. (cur and " — reopen the panel to see live data." or " — reopen the panel to see fake rows."))
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel closed",
  hide = true,
  run = function()
    -- Called BY the panel itself AFTER it has hidden its own container (the
    -- X button and the closing-render boot path both route here). Lua only
    -- clears state: it must never editor.hidePanel a slot a native pane may
    -- share (hidePanel destroys both panes on SB 3.0). The arbitration
    -- script's covered/uncovered reporting keeps the slot flags current.
    mikiedi.panel_stacked = nil
    mikiedi.panel_open = nil
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel open",
  hide = true,
  run = function(args)
    -- Self-heal from the parent arbitration script: it re-announces which
    -- slot actually holds our panel (config.persist reloads this env and
    -- wipes panel_open, so remembered state drifts).
    local slot = "rhs"
    if type(args) == "table" then
      local a = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      a = tostring(a)
      if a == "lhs" or a == "rhs" then slot = a end
    end
    mikiedi.panel_open = slot
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel covered",
  hide = true,
  run = function(args)
    local slot = "rhs"
    if type(args) == "table" then
      local a = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      a = tostring(a)
      if a == "lhs" or a == "rhs" then slot = a end
    end
    mikiedi.panel_covered = mikiedi.panel_covered or {}
    mikiedi.panel_covered[slot] = true
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel uncovered",
  hide = true,
  run = function(args)
    local slot = "rhs"
    if type(args) == "table" then
      local a = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      a = tostring(a)
      if a == "lhs" or a == "rhs" then slot = a end
    end
    mikiedi.panel_covered = mikiedi.panel_covered or {}
    mikiedi.panel_covered[slot] = false
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel stacked",
  hide = true,
  run = function()
    -- Pushed by the parent arbitration script when a native pane takes
    -- our slot and covers us. Lets the top-bar toggle bring us back on top.
    if mikiedi.panel_open then mikiedi.panel_stacked = true end
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel unstacked",
  hide = true,
  run = function()
    mikiedi.panel_stacked = nil
    return true
  end,
}

command.define {
  name = "Mikiedi: Dock panel",
  hide = true,
  run = function(args)
    -- The panel JS passes [currentSlot, newSlot]: config.persist (which the
    -- dock menu calls first) reloads this Lua env, so panel_open cannot be
    -- trusted here. Fall back to state when no args arrive.
    local newslot, oldslot = "rhs", nil
    if type(args) == "table" then
      local a1 = tostring(args[1] or (args.arrayPart and args.arrayPart[1]) or "")
      local a2 = tostring(args[2] or (args.arrayPart and args.arrayPart[2]) or "")
      if a2 ~= "" then
        oldslot, newslot = a1, a2
      elseif a1 ~= "" then
        newslot = a1
        oldslot = mikiedi.panel_open
      end
    else
      oldslot = mikiedi.panel_open
    end
    if newslot ~= "lhs" and newslot ~= "rhs" then newslot = "rhs" end
    if oldslot ~= "lhs" and oldslot ~= "rhs" then oldslot = nil end
    mikiedi.panel_stacked = nil
    mikiedi.panel_open = nil
    -- Only OUR previous slot needs closing, via the covered-aware closer
    -- (hidePanel destroys any native pane sharing the slot, so never sweep
    -- all four).
    if oldslot and oldslot ~= newslot then
      mikiedi.close_panel(oldslot)
    end
    mikiedi.show_panel(newslot)
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel data",
  hide = true,
  run = function()
    mikiedi.last_payload = mikiedi.panel_payload()
    return mikiedi.last_payload
  end,
}

command.define {
  name = "Mikiedi: Panel poll",
  hide = true,
  run = function()
    if mikiedi.demo_on() then
      -- Demo of a FAILED retrieval refresh: the poll alternates warn (theoretically
      -- temporary) and crit (unexpected) so both dot tones can be reviewed. The
      -- panel shows the corner dot on the refresh button plus a matching banner.
      mikiedi._demo_poll_n = (mikiedi._demo_poll_n or 0) + 1
      local kind = (mikiedi._demo_poll_n % 2 == 1) and "warn" or "crit"
      return { bridgeOk = true, demoRefreshFail = true, errKind = kind,
        errDetail = "demo: simulated retrieval refresh failure (try " .. mikiedi._demo_poll_n .. ")",
        -- v0.6.5: identical to payload.conflicts — the badge and the tab now
        -- literally cannot disagree (the demo used to say 2 here and show 3).
        conflicts = {
          { slug = "demo-note", at = "2026-11-29T15:05:00Z" },
          { slug = "demo-long", at = "2026-11-29T15:12:00Z" },
          { slug = "wyatt-kuhns", at = "2026-11-28T09:00:00Z" },
        }, lastRefreshAt = "2026-11-29T15:20:00Z", pendingRefresh = false }
    end
    local conflicts, lastRefreshAt, pendingRefresh = {}, nil, nil
    local bridgeOk = true
    local okS, sResp = pcall(mikiedi.call, { op = "status" })
    if okS and sResp.result then
      conflicts = sResp.result.conflicts or {}
      pendingRefresh = sResp.result.pendingRefresh
      if sResp.result.lastRefresh then lastRefreshAt = sResp.result.lastRefresh.at end
    else
      bridgeOk = false
    end
    -- Dot classification: theoretically temporary failures (timeouts,
    -- connection blips) are warns; anything unexpected is critical. Conflicts
    -- are NOT failures — they surface in the Conflicts tab.
    local errKind, errDetail = nil, nil
    if not bridgeOk then
      local msg = string.lower(tostring(sResp))
      if msg:find("timeout") or msg:find("timed out") or msg:find("unreachable") or msg:find("connection") or msg:find("temporar") then
        errKind = "warn"
      else
        errKind = "crit"
      end
      errDetail = tostring(sResp)
    end
    return { bridgeOk = bridgeOk, errKind = errKind, errDetail = errDetail, conflicts = conflicts, lastRefreshAt = lastRefreshAt, pendingRefresh = pendingRefresh }
  end,
}

command.define {
  name = "Mikiedi: Panel resolve",
  hide = true,
  run = function(args)
    local slug, action = "", "keep-cadet"
    if type(args) == "table" then
      local a1 = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      local a2 = args[2] or (args.arrayPart and args.arrayPart[2]) or ""
      slug, action = tostring(a1), tostring(a2)
      if action ~= "keep-cadet" and action ~= "publish-sb" then action = "keep-cadet" end
    end
    if slug == "" then return { ok = false, err = "no conflict slug given" } end
    local ok, err = pcall(function()
      local payload = { op = "resolve", slug = slug, action = action }
      if action == "publish-sb" then
        local okr, sbText = pcall(space.readPage, mikiedi.slug_page(slug))
        if not okr or type(sbText) ~= "string" then error("no SilverBullet copy of '" .. slug .. "' found to publish", 0) end
        payload.content = sbText
      end
      local rf = mikiedi.refresh_flag()
      if rf ~= nil then payload.refresh = rf end
      local resp = mikiedi.call(payload)
      local r = resp.result.pages[1]
      if r.status ~= "resolved" then error("'" .. tostring(r.status) .. "': " .. tostring(r.detail), 0) end
      if action == "keep-cadet" then
        local pr = mikiedi.call({ op = "page", slug = slug })
        if pr.result.content ~= nil then space.writePage(mikiedi.slug_page(slug), pr.result.content) end
      end
      pcall(space.deletePage, "Mikiedi/Conflicts/" .. slug)
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true }
  end,
}

command.define {
  name = "Mikiedi: Panel current page",
  hide = true,
  run = function()
    -- v0.6.2: the panel's Draft tab polls this to track the page the user is
    -- actually viewing (the client editor API has no getCurrentPage syscall,
    -- and the payload's slug goes stale between data builds). v0.6.8: the
    -- result is the mapped bridge slug (prefix stripped) so it matches the
    -- row slugs; empty string when the page is not a Mikiedi page.
    return mikiedi.page_slug(editor.getCurrentPage()) or ""
  end,
}

command.define {
  name = "Mikiedi: Panel drafts publish",
  hide = true,
  run = function(args)
    -- v0.6 Draft tab: batch-publish the checkbox selection. Reuses the same
    -- publish engine as the commands (conflicts/adopt/stale-editor behave
    -- identically); the panel refreshes its data afterwards, where published
    -- pages drop out and conflicted/error pages show their chips.
    -- v0.6.4: the selection may include QUEUED DELETIONS — locally deleted
    -- pages the bridge still has in Cadet memory. Only rows the drafts
    -- engine itself marked status "deleted" may arrive as deletions (the
    -- panel sends them in a separate list), and each deletion is CAS-guarded
    -- against Cadet's live copy with a pre-image snapshot, exactly like the
    -- deletions queued by "Mikiedi: Queue current page for deletion".
    local publishList, delList = {}, {}
    local obj = (type(args) == "table" and args.arrayPart and type(args.arrayPart[1]) == "table") and args.arrayPart[1] or (type(args) == "table" and type(args.publish) == "table" and args or nil)
    if obj then
      for _, s in ipairs(obj.publish or {}) do
        if type(s) == "string" and s ~= "" then table.insert(publishList, s) end
      end
      for _, s in ipairs(obj.del or {}) do
        if type(s) == "string" and s ~= "" then table.insert(delList, s) end
      end
    else
      local list = (type(args) == "table" and args.arrayPart) or args
      if type(list) == "table" then
        for _, s in ipairs(list) do
          if type(s) == "string" and s ~= "" then table.insert(publishList, s) end
        end
      end
    end
    if #publishList == 0 and #delList == 0 then return { ok = false, err = "no pages selected" } end
    local published, deleted = 0, 0
    local errors = {}
    local ok, err = pcall(function()
      local entries = {}
      for _, slug in ipairs(publishList) do
        local okR, text = pcall(space.readPage, mikiedi.slug_page(slug))
        if okR and type(text) == "string" then
          table.insert(entries, { slug = slug, content = text })
        else
          table.insert(errors, slug .. ": no local copy to publish")
        end
      end
      if #entries > 0 then
        mikiedi.publish_pages(entries)
        published = #entries
      end
      for _, slug in ipairs(delList) do
        local okd, derr = pcall(function()
          -- Fetch Cadet's live hash first: the delete op is CAS-guarded and
          -- refuses without the exact current hash.
          local pr = mikiedi.call({ op = "page", slug = slug })
          local h = pr.result and pr.result.hash or nil
          if h == nil then error("nothing exists in Cadet memory to delete", 0) end
          local dr = mikiedi.call({ op = "delete", slug = slug, baseHash = h })
          local r = dr.result and dr.result.pages and dr.result.pages[1] or nil
          if r and r.status == "deleted" then
            deleted = deleted + 1
          else
            error(tostring(r and (r.detail or (r.issues and r.issues[1])) or (dr.err or "delete refused")), 0)
          end
        end)
        if not okd then table.insert(errors, slug .. ": " .. tostring(derr)) end
      end
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    if #errors > 0 then return { ok = true, published = published, deleted = deleted, errors = errors } end
    return { ok = true, published = published, deleted = deleted }
  end,
}

command.define {
  name = "Mikiedi: Panel drafts revert",
  hide = true,
  run = function(args)
    -- v0.6 Draft tab Revert: restore the selected pages to what SilverBullet
    -- last published, from the bridge's own version store. This is NOT a
    -- sync — Cadet memory is never fetched and never written.
    local slugs = {}
    if type(args) == "table" then
      local list = args.arrayPart or args
      for _, s in ipairs(list) do
        if type(s) == "string" and s ~= "" then table.insert(slugs, s) end
      end
    end
    if #slugs == 0 then return { ok = false, err = "no pages selected" } end
    local reverted, errors = {}, {}
    local ok, err = pcall(function()
      local resp = mikiedi.call({ op = "revert", slugs = slugs })
      for _, r in ipairs(resp.result.pages) do
        if r.status == "reverted" and r.content ~= nil then
          space.writePage(mikiedi.slug_page(r.slug), r.content)
          table.insert(reverted, r.slug)
        else
          table.insert(errors, r.slug .. ": " .. (r.issues and r.issues[1] or "revert failed"))
        end
      end
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true, reverted = reverted, errors = errors }
  end,
}

command.define {
  name = "Mikiedi: Panel drafts clear",
  hide = true,
  run = function(args)
    -- v0.6 Draft tab clear (X): hide one draft row until its content changes
    -- again. Nothing is written, published or adopted. v0.6.7: also the
    -- REMOVE action for new rows — when the panel doesn't pass content, read
    -- the page here so the dismissal hash matches what's on file.
    local slug, content = "", nil
    if type(args) == "table" then
      local a1 = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      local a2 = args[2] or (args.arrayPart and args.arrayPart[2]) or nil
      slug = tostring(a1)
      if type(a2) == "string" then content = a2 end
    end
    if slug == "" then return { ok = false, err = "no draft row given" } end
    if content == nil then
      local okR, text = pcall(space.readPage, mikiedi.slug_page(slug))
      if okR and type(text) == "string" then content = text end
    end
    if content == nil then return { ok = false, err = "no draft row content" } end
    local ok, err = pcall(function()
      mikiedi.call({ op = "clearDrafts", pages = { { slug = slug, content = content } } })
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true }
  end,
}

command.define {
  name = "Mikiedi: Panel drafts unqueue",
  hide = true,
  run = function(args)
    -- v0.6.7: drop a page's draft-queue entry (the queued row's remove
    -- button). Nothing is written, published or adopted.
    local slug = ""
    if type(args) == "table" then
      slug = tostring(args[1] or (args.arrayPart and args.arrayPart[1]) or "")
    end
    if slug == "" then return { ok = false, err = "no draft row given" } end
    local ok, err = pcall(function()
      mikiedi.call({ op = "unqueue", slug = slug })
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true }
  end,
}

-- v0.6.8 (Wyatt): namespace-prefix remap. The panel's Settings save flow
-- calls plan (how many pages WOULD move) for the confirmation prompt, then
-- apply (do the moves, report counts). Renaming = write the new page, then
-- delete the old one, so a failed write never destroys anything. Cadet
-- memory is never touched: the bridge keeps seeing bare slugs.
local function mk_parse_prefix(args)
  local newP = ""
  if type(args) == "table" then
    newP = tostring(args[1] or (args.arrayPart and args.arrayPart[1]) or "")
  end
  newP = newP:gsub("%s+", ""):gsub("/+$", "")
  return newP
end

command.define {
  name = "Mikiedi: Panel prefix plan",
  hide = true,
  run = function(args)
    local newP = mk_parse_prefix(args)
    local count = 0
    local ok, err = pcall(function()
      for _, meta in ipairs(space.listPages()) do
        local name = meta.name or meta
        local s = mikiedi.page_slug(name)
        if s then
          local target = (newP ~= "") and (newP .. "/" .. s) or s
          if target ~= name then
            local okE = pcall(space.readPage, target)
            if not okE then count = count + 1 end
          end
        end
      end
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true, count = count, prefix = newP }
  end,
}

command.define {
  name = "Mikiedi: Panel prefix apply",
  hide = true,
  run = function(args)
    local newP = mk_parse_prefix(args)
    local moves = {}
    local skipped = 0
    local ok, err = pcall(function()
      for _, meta in ipairs(space.listPages()) do
        local name = meta.name or meta
        local s = mikiedi.page_slug(name)
        if s then
          local target = (newP ~= "") and (newP .. "/" .. s) or s
          if target ~= name then
            local okE = pcall(space.readPage, target)
            if okE then
              skipped = skipped + 1 -- target already exists: leave both alone
            else
              table.insert(moves, { from = name, to = target })
            end
          end
        end
      end
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    local moved, failed = 0, 0
    local total = #moves
    for i, m in ipairs(moves) do
      local okR, text = pcall(space.readPage, m.from)
      if okR and type(text) == "string" then
        local okW = pcall(space.writePage, m.to, text)
        if okW then
          pcall(space.deletePage, m.from)
          moved = moved + 1
        else
          failed = failed + 1
        end
      else
        failed = failed + 1
      end
      -- SB dialogs cannot live-update; flash notifications are the progress
      -- surface while a long remap runs (the panel shows the final counts).
      if total > 15 and i % 10 == 0 then
        pcall(editor.flashNotification, "Mikiedi: remapping pages… " .. i .. "/" .. total)
      end
    end
    pcall(editor.flashNotification, "Mikiedi: remapped " .. moved .. " of " .. total .. " pages to " .. (newP ~= "" and (newP .. "/") or "no prefix") .. ".")
    return { ok = true, moved = moved, failed = failed, skipped = skipped, total = total }
  end,
}

mikiedi.help_html = function()
  local parts = {
    [[<div><b>Mikiedi</b> is the bridge between this SilverBullet space and a Cadet assistant's memory store. Pages you publish here are validated, revision-guarded (CAS), snapshotted, journaled, and versioned on the Cadet side. Conflicts are preserved, never auto-resolved. This space is a front-end: Cadet's copy is the canonical one.</div>]],
    [[<div><h3>Panel layout</h3><ul>
<li><b>Header:</b> the version badge (dotted underline) opens the changelog screen, the panel icon moves the panel (left / right sidebar), and X closes it. Pressing the top-bar Mikiedi button again closes the panel, like native sidebars; your placement and (on left/right, desktop) the sidebar width are remembered. The sidebar drag strip sits on the panel's inner edge.</li>
<li><b>Tab row:</b> the circular arrow refreshes (it also spins on its own while a sync runs in the background), the gear opens Settings, and the pill tabs switch between Draft, History and Conflicts — the Conflicts tab carries a count badge when conflicts exist. The bug icon opens the issue tracker, the cat icon the repository, and Help opens this screen. Whichever screen is open shows its control in the theme's accent color, like native sidebars.</li>
<li><b>Notification banner:</b> notices appear in a strip between the tab row and the content, one at a time in priority order (close one to see the next; "+N" counts the rest). Regular notices use the accent highlighter tone; warns are school-bus yellow; critical is exact red. Notices clamp to a single line; when the full text is longer, a <code>More</code> button opens the complete notice. Clickable notices (updates, mismatches) take you to the relevant place. Anything can queue one — update availability, a SilverBullet/Cadet version mismatch, hard bridge failures.</li>
</ul></div>]],
    [[<div><h3>Draft tab</h3><ul>
<li><b>Queue</b> — pages whose draft differs from the version SilverBullet has on file as the Cadet state, A-Z. Edit pages freely (even while the bridge is offline): nothing appears here until a page's content differs from that on-file state. Pages created in this space queue themselves the moment they are saved with any content in them. Select pages with the checkboxes, filter with the search box (it fuzzy-matches titles first, then diff content), expand a row for the diff (content or frontmatter, line numbers on the right, an only-show-changes toggle, and a resizable diff box). The <b>Publish</b> button publishes the selection to Cadet; <b>Revert</b> returns it to the on-file state (unpublished edits are lost — never a sync), and each row's minus button reverts just that page, telling you first how many changes it will discard. Chips mark pages a conflict or error sent back to drafts: a conflict chip jumps to the Conflicts tab, an error chip opens its details. A queued deletion (a page deleted here that still exists in Cadet memory — publishing the selection carries the deletion, CAS-guarded) shows as its own row style instead of a chip: struck-through grey title on a lightly greyed-out row with a red − dot. Pages created here but never published read bold and carry a green + dot; their row button <b>removes</b> the page from the queue instead of reverting (the page stays in SilverBullet and reappears if it changes again). The change map's pills divide the whole page into fifths, metadata ignored — green where additions dominate, red where deletions dominate (an exact tie counts as removed; there is no grey state), faint grey where nothing changed — and fifths beyond a very short page's content inherit the page's overall verdict, so a one-line new page reads all green. An expanded row whose page has no frontmatter shows no content/metadata tab selector at all, and the top page selector stays visible as long as the list is long enough to call for it, however far you page.</li>
</ul></div>]],
    [[<div><h3>History tab</h3><ul>
<li><b>Versions</b> — the current page's recorded history; the diff viewer compares any two of the ten most recent states. Undo/redo step the Cadet copy back and forward.</li>
<li><b>Operation log</b> — recent bridge operations; click a row to open that page.</li>
</ul></div>]],
    [[<div><h3>Commands</h3><ul>
<li><code>Mikiedi: Pull all pages from Cadet</code> — fetch the whole store into this space (local edits never overwritten).</li>
<li><code>Mikiedi: Add current page to draft</code> / <code>Add page to draft…</code> — stage pages for the next Publish (draft queue).</li>
<li><code>Mikiedi: Refresh from Cadet</code> — pull the canonical version with conflict safety.</li>
<li><code>Mikiedi: Queue current page for deletion</code> — delete the local copy now; the Cadet deletion carries on the next Publish (CAS-guarded, pre-image kept).</li>
<li><code>Mikiedi: Apply retention now</code> — prune the Cadet-side log and versions per Settings.</li>
<li><code>Mikiedi: Status</code> / <code>Mikiedi: Adopt Cadet state</code> — sync diagnostics and baseline recording.</li>
</ul></div>]],
    [[<div><h3>Settings</h3><ul>
<li><b>Bridge URL + token</b> — the Cadet ingress endpoint and its bearer token. The token is write-only: it is never displayed back.</li>
<li><b>Pull exclusions</b> — slug prefixes the Pull command will not fetch.</li>
<li><b>Queue namespace prefix</b> — nests this space's Mikiedi pages under <code>&lt;prefix&gt;/&lt;name&gt;</code> (default <code>Cadet</code>), e.g. <code>Cadet/wyatt</code>, so a mixed-use space keeps its memory mirror in one folder. The bridge keeps seeing the bare slug, so Cadet memory, baselines and the queue are untouched by the prefix. Saving a change confirms first (with the number of pages that will move), renames with progress notifications, then reports how many pages were remapped. Leave empty to use bare page names. Multi-user safety of this and the other queue features is a known follow-up (roadmap).</li>
<li><b>Retention</b> — separate policy for the log (the operation journal) and versions (full page copies behind diffs and undo/redo). Each takes an amount plus a unit, or <code>forever</code> / <code>never</code>. <code>never</code> on the log stops recording; <code>never</code> on versions disables undo/redo.</li>
</ul></div>]],
    [[<div><h3>Root pages</h3><div>The assistant's workspace-root files — <code>now</code>, <code>soul</code>, <code>identity</code>, <code>heartbeat</code> — are included as regular editable pages. They have no frontmatter and cannot be deleted through the bridge; publishing them writes straight back to the assistant's live state files.</div></div>]],
    [[<div><h3>Multiple tabs / sessions</h3><div>If two SilverBullet tabs have the same page open, publishing from a stale tab is refused with a 'refresh first' advisory inside a short window after the other tab's publish. Nothing is overwritten silently; refresh and publish again.</div></div>]],
    [[<div><h3>Notifications</h3><ul>
<li><b>Update available</b> — once per boot, a banner with the new version; clicking it opens the changelog. Critical releases (see below) raise the banner in exact red instead.</li>
<li><b>Critical releases</b> — include the word <code>critical</code>, <code>security</code> or <code>exploit</code> in a GitHub release title or body to mark it; the update banner and dot then use the critical tone. Reserve it for fixes users should install immediately.</li>
<li><b>Version mismatch</b> — if the panel version differs from the Cadet bridge's version, a yellow warn banner appears once per boot; refresh Mikiedi from Cadet to sync.</li>
<li><b>Bridge failures</b> — the refresh button's corner dot is yellow for theoretically temporary failures (timeouts, connection blips) and exact red for unexpected ones; a hard failure also raises a critical banner. Conflicts are not failures — they live in the Conflicts tab.</li>
<li><b>Long notices</b> — banners clamp to a single line; when the full text is longer, a <code>More</code> button appears next to the dismiss icon and opens the complete notice in a popup over the sidebar.</li>
<li><b>Star reminder</b> — after a few days of use, a one-time banner suggests starring the repository.</li>
</ul></div>]],
    [[<div>Repo: <a href="]] .. MIKIEDI_REPO .. [[" target="_blank">]] .. MIKIEDI_REPO .. [[</a></div>]],
  }
  return table.concat(parts, "\n")
end

local function apply_undo_redo(label, op)
  local name = editor.getCurrentPage()
  local slug = mikiedi.page_slug(name)
  if slug == nil then
    editor.alert("Mikiedi: library/config pages and pages outside the configured prefix are not part of the bridge.")
    return
  end
  local valid, why = mikiedi.check_slug(slug)
  if not valid then
    editor.alert(why)
    return
  end
  if not editor.confirm(label .. " the Cadet copy of '" .. slug .. "' to its previous state?\n\nThe local copy is replaced with the restored Cadet version (your unpublished local edits to this page would be lost).", { destructive = true }) then
    return
  end
  local resp = mikiedi.call({ op = op, slug = slug })
  local r = resp.result.pages[1]
  if r.status == "published" then
    local pr = mikiedi.call({ op = "page", slug = slug })
    if pr.result.content ~= nil then space.writePage(name, pr.result.content) end
    editor.flashNotification("Mikiedi: " .. label:lower() .. " applied to '" .. name .. "'." .. mikiedi.describe_refresh(resp.result.refresh))
  elseif r.status == "deleted" then
    if editor.confirm("The undo restored the state where this page was deleted in Cadet. Also delete the local copy?", { destructive = true }) then
      space.deletePage(name)
      editor.flashNotification("Mikiedi: '" .. name .. "' undone to deleted; local copy removed.")
    end
  else
    editor.alert("Mikiedi " .. op .. " result: " .. tostring(r.status) .. " — " .. tostring(r.detail))
    return
  end
end

command.define {
  name = "Mikiedi: Undo current page",
  run = function()
    local ok, err = pcall(function() apply_undo_redo("Undo", "undo") end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Redo current page",
  run = function()
    local ok, err = pcall(function() apply_undo_redo("Redo", "redo") end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Apply retention now",
  run = function()
    local ok, err = pcall(function()
      if not editor.confirm("Prune the Cadet-side log and version history now, per the configured retention?\n\nPruned journal lines are archived on the Cadet side (journal-archive.jsonl), never silently destroyed; pruned version content is removed for good.", { destructive = true }) then
        return
      end
      local resp = mikiedi.call({ op = "prune" })
      local r = resp.result
      editor.flashNotification("Mikiedi prune: journal lines archived " .. tostring(r.journalArchived or 0) ..
        (r.journalCleared and " (log cleared)" or "") ..
        ", versions removed " .. tostring(r.versionsRemoved or 0) .. ".")
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Open help",
  run = function()
    local ok, err = pcall(function()
      local name = mikiedi.ensure_help()
      editor.navigate(name)
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}
```

```space-lua
-- The panel's client JS lives in its own space-lua block: SB's Lua parser
-- (tree-sitter based) fails on chunks past roughly 100KB compiled — the
-- v0.5.4 panel script pushed the single-block chunk over that line (real
-- Lua 5.4 compiles the identical source fine). Split into concatenated
-- long strings AND a separate block to keep every chunk well under it.
mikiedi_panel_script_a = [=[const raw = JSON.parse(document.getElementById("mk-data").textContent);
let data = raw && raw.stringKeys ? raw.stringKeys : raw;
const fixArr = (v) => {
  if (v && typeof v === "object" && !Array.isArray(v) && ("arrayPart" in v || "stringKeys" in v)) {
    const o = {};
    if (v.arrayPart) for (let i = 0; i < v.arrayPart.length; i++) o[i + 1] = v.arrayPart[i];
    if (v.stringKeys) for (const k of Object.keys(v.stringKeys)) o[k] = v.stringKeys[k];
    v = o;
  }
  if (Array.isArray(v)) return v.map(fixArr);
  if (v && typeof v === "object") {
    const ks = Object.keys(v);
    if (ks.length > 0 && ks.every((k, i) => k === String(i + 1))) return ks.map((k) => fixArr(v[k]));
    if (ks.length > 0 && ks.every((k, i) => k === String(i))) return ks.map((k) => fixArr(v[k]));
    const o = {};
    for (const k of ks) o[k] = fixArr(v[k]);
    return o;
  }
  return v;
};
data = fixArr(data) || data;
// Empty Lua tables arrive as {} (truthy but not arrays); normalize list fields.
const asArr = (x) => Array.isArray(x) ? x : (x && typeof x === "object" ? Object.keys(x).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => x[k]) : []);
const call = (name, ...args) => syscall(name, ...args);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const el = (id) => document.getElementById(id);

// --- theme bootstrapping: sample the parent client's theme vars (same-origin srcdoc).
// The SB client only pushes theme CSS into panel iframes on theme CHANGE, never
// on first open, and the old Lua-side getComputedStyle sampling silently failed
// on 3.0. Sample the parent document here and keep it fresh.
const THEME_VARS = [
  "--root-color", "--root-background-color", "--subtle-color",
  "--subtle-background-color", "--meta-color", "--meta-subtle-color",
  "--link-color", "--panel-background-color", "--panel-border-color",
  "--modal-background-color", "--modal-border-color", "--modal-shadow-color",
  "--text-field-background-color", "--button-background-color", "--button-color",
  "--primary-button-background-color", "--primary-button-color",
  "--tone-accent", "--tone-accent-soft", "--tone-success", "--tone-success-soft",
  "--tone-warning", "--tone-warning-soft", "--tone-danger", "--tone-danger-soft",
  "--tone-info", "--tone-info-soft", "--ui-font", "--editor-monospace-font",
  "--ui-surface-border-color", "--ui-surface-hover-background-color",
  "--top-background-color", "--top-color", "--top-border-color",
  "--top-subtle-color", "--top-subtle-background-color",
  "--top-accent-color", "--top-accent-background-color", "--top-highlight-color",
  "--ui-radius-pill", "--ui-accent-muted-soft-color", "--ui-accent-text-color",
  "--ui-accent-color", "--modal-color",
];
function applyThemeVars() {
  try {
    const pdoc = window.parent && window.parent.document;
    if (!pdoc) return;
    const cs = pdoc.defaultView.getComputedStyle(pdoc.documentElement);
    const defs = [];
    for (const n of THEME_VARS) {
      const v = cs.getPropertyValue(n).trim();
      if (v) defs.push(n + ":" + v);
    }
    if (defs.length) {
      let st = document.getElementById("mk-themevars");
      if (!st) { st = document.createElement("style"); st.id = "mk-themevars"; document.head.appendChild(st); }
      st.textContent = ":root{" + defs.join(";") + "}";
    }
  } catch (e) {}
}
applyThemeVars();
try {
  const pdoc = window.parent && window.parent.document;
  if (pdoc && window.parent.MutationObserver) {
    new window.parent.MutationObserver(applyThemeVars).observe(pdoc.documentElement, { attributes: true, attributeFilter: ["data-sb-scheme", "data-theme", "style"] });
  }
  if (window.parent && window.parent.matchMedia) {
    const mq = window.parent.matchMedia("(prefers-color-scheme: dark)");
    if (mq.addEventListener) mq.addEventListener("change", applyThemeVars);
  }
} catch (e) {}

const ICONS = {
  dock: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="9.5" y="4.5" width="3" height="7" rx="0.5"/></g></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  // Mirrored horizontally: the arrowhead moves to the top-left corner, so the
  // top-right corner where the bridge-error dot sits stays clear.
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><g transform="translate(24 0) scale(-1 1)"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></g></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  issues: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M17.47 9c1.93-.2 3.53-1.9 3.53-4"/><path d="M22 13h-4"/><path d="M21 21c0-2.1-1.7-3.9-3.8-4"/></svg>',
  repo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>',
  left: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="3.5" y="4.5" width="3" height="7" rx="0.5"/></g></svg>',
  right: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="9.5" y="4.5" width="3" height="7" rx="0.5"/></g></svg>',
  bottom: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="3.5" y="9" width="9" height="2.5" rx="0.5"/></g></svg>',
  float: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><g fill="currentColor" stroke="none"><rect x="4.5" y="5" width="7" height="4.5" rx="0.5"/></g></svg>',
};
for (const [act, svg] of Object.entries(ICONS)) {
  const btn = document.querySelector('[data-act="' + act + '"]');
  if (btn) btn.innerHTML = svg;
}
el("mk-refresh").innerHTML = ICONS.refresh;
el("mk-gear").innerHTML = ICONS.gear;
// Corner badges: the bridge-error dot lives ON the refresh button (top-right).
const errBadge = document.createElement("span");
errBadge.className = "mk-errdot";
errBadge.id = "mk-err";
errBadge.hidden = true;
el("mk-refresh").appendChild(errBadge);
el("mk-version").textContent = "v" + (data.version || "0.0.0");

// --- notification banner: one at a time, priority-sorted (crit > warn > info).
// Anything in Mikiedi can queue one with notify(tone, text, {id, html, click}).
const bannerQ = [];
const BANNER_RANK = { crit: 0, warn: 1, info: 2 };
function renderBanner() {
  const box = el("mk-banner");
  if (!bannerQ.length) { box.hidden = true; return; }
  bannerQ.sort((a, b) => BANNER_RANK[a.tone] - BANNER_RANK[b.tone]);
  const b = bannerQ[0];
  box.hidden = false;
  box.className = "mk-banner tone-" + b.tone;
  const t = el("mk-banner-text");
  if (b.html) t.innerHTML = b.html; else t.textContent = b.text;
  // Dynamic More: show it only when the single-line clamp actually
  // truncates the text (scrollHeight exceeds the one-line client box), so no
  // hardcoded length can ever trail a notice off without offering More.
  const bannerText = t;
  requestAnimationFrame(() => {
    const moreBtn = el("mk-banner-morebtn");
    if (moreBtn && bannerText) moreBtn.hidden = !(bannerText.scrollHeight > bannerText.clientHeight + 1);
  });
  const more = el("mk-banner-more");
  more.hidden = bannerQ.length < 2;
  more.textContent = "+" + (bannerQ.length - 1);
}
// v0.6.8 (Wyatt): re-check the More button whenever the sidebar is RESIZED
// after a banner is already up — narrowing the sidebar can start truncating
// a notice that fit at render time (and widening can make the button
// pointless). The iframe fires window resize when the panel is dragged;
// a ResizeObserver on the banner catches width-driven reflow that no event
// carries. Same scrollHeight test as the render-time check.
function bannerMoreCheck() {
  const box = el("mk-banner");
  const t = el("mk-banner-text");
  const m = el("mk-banner-morebtn");
  if (!box || box.hidden || !t || !m) return;
  m.hidden = !(t.scrollHeight > t.clientHeight + 1);
}
window.addEventListener("resize", bannerMoreCheck, { passive: true });
if (window.ResizeObserver) {
  new ResizeObserver(bannerMoreCheck).observe(el("mk-banner"));
}
// "More" popup: dims the sidebar and shows the full notice in a rounded box.
const popupEl = el("mk-popup");
// The popup footer is rebuilt per dialog: the standard dialogue gets its
// single OK button back every time; custom dialogs (Draft tab error chips,
// revert/clear confirmations) put their option buttons in its place.
// v0.6.5 convention (Wyatt): the affirmative sits RIGHTMOST in the accent
// color — warn/critical red instead when the primary action is destructive —
// and alternative actions sit to its left in plain secondary grey. The
// ordering is enforced here so call sites can list buttons naturally.
function popupFoot(buttons) {
  const foot = document.querySelector(".mk-popup-foot");
  foot.innerHTML = "";
  const list = (buttons || [{ label: "OK" }]).slice();
  const isAffirmative = (b) => b.primary || b.danger || list.length === 1;
  const ordered = list.filter((b) => !isAffirmative(b)).concat(list.filter(isAffirmative));
  for (const b of ordered) {
    const btn = document.createElement("button");
    btn.textContent = b.label;
    if (b.danger) btn.classList.add("mk-foot-danger");
    else if (b.primary) btn.classList.add("mk-foot-primary");
    btn.addEventListener("click", (ev) => { ev.stopPropagation(); closePopup(); if (b.cb) b.cb(); });
    foot.appendChild(btn);
  }
}
function openPopup(html) {
  popupFoot(null);
  el("mk-popup-content").innerHTML = html;
  popupEl.hidden = false;
}
// The standard dialogue with option buttons next to / in place of OK.
function openDialog(html, buttons) {
  el("mk-popup-content").innerHTML = html;
  popupFoot(buttons);
  popupEl.hidden = false;
}
function closePopup() { popupEl.hidden = true; }
el("mk-popup-close").addEventListener("click", (ev) => { ev.stopPropagation(); closePopup(); });
el("mk-popup-backdrop").addEventListener("click", closePopup);
el("mk-banner-morebtn").addEventListener("click", (ev) => {
  ev.stopPropagation();
  const b = bannerQ[0];
  if (!b) return;
  openPopup(b.html || esc(b.text || "").replace(/\n/g, "<br>"));
});
function notify(tone, text, opts) {
  opts = opts || {};
  const id = opts.id || tone + ":" + text.slice(0, 60);
  if (bannerQ.some((x) => x.id === id)) return;
  // Boot notices (opts.once) are once per tab boot: remember them in
  // sessionStorage so a dock re-render doesn't re-queue them.
  if (opts.once) {
    try {
      const seen = JSON.parse(sessionStorage.getItem("mk-seen") || "{}");
      if (seen[id]) return;
      seen[id] = true;
      sessionStorage.setItem("mk-seen", JSON.stringify(seen));
    } catch (e) {}
  }
  bannerQ.push({ id, tone, text, html: opts.html, click: opts.click, action: opts.action });
  renderBanner();
}
// Declarative click targets a notice can carry in its payload (Lua can't
// send functions): "changelog", "url:<href>", "navigate:<slug>", "refresh".
function runNoticeAction(a) {
  if (!a) return;
  if (a === "changelog") show("changelog");
  else if (a.indexOf("url:") === 0) call("editor.openUrl", a.slice(4));
  else if (a.indexOf("navigate:") === 0) call("editor.navigate", a.slice(9));
  else if (a === "refresh") refreshData(true);
}
el("mk-banner-close").addEventListener("click", (ev) => {
  ev.stopPropagation();
  bannerQ.shift();
  renderBanner();
});
el("mk-banner").addEventListener("click", (ev) => {
  if (ev.target.closest(".mk-banner-close") || ev.target.closest(".mk-banner-morebtn")) return;
  const b = bannerQ[0];
  if (!b) return;
  if (b.click) b.click();
  else runNoticeAction(b.action);
});

// --- boot notices: update available (critical when the release says so),
// SilverBullet/Cadet version mismatch, and the once-ever star-the-repo nudge.
async function bootNotices() {
  try {
    let first = fixArr(await call("clientStore.get", "mikiedi.firstUse"));
    if (!first || !first.at) { await call("clientStore.set", "mikiedi.firstUse", { at: Date.now() }); first = { at: Date.now() }; }
    const asked = fixArr(await call("clientStore.get", "mikiedi.starAsk"));
    if (!asked || !asked.at) {
      if (Date.now() - (first.at || Date.now()) > 3 * 864e5) {
        await call("clientStore.set", "mikiedi.starAsk", { at: Date.now() });
        notify("info", "Using Mikiedi? Star the repository — it helps others find it.", {
          id: "star", once: true,
          html: "Using Mikiedi? <a href='" + esc(data.repo) + "' target='_blank'>Star it on GitHub</a> — it helps others find it.",
          click: () => call("editor.openUrl", data.repo || ""),
        });
      }
    }
  } catch (e) {}
  const upd = updateAvailable();
  if (upd) {
    notify(upd.critical ? "crit" : "info", "Update available: v" + upd.latest + " — click to view the changelog.", { id: "update", once: true, click: () => show("changelog") });
  }
  const bv = data.bridge_version;
  if (bv && verCmp(String(bv), data.version || "0.0.0") !== 0) {
    notify("warn", "Version mismatch: the Cadet bridge runs v" + bv + " but this panel is v" + data.version + " — click to refresh and retry.", { id: "vmm", once: true, click: () => refreshData(true) });
  }
}

// --- state ---
let screen = "draft";
let updates = null;
let spinTimer = null;

function setSpin(on) {
  const b = el("mk-refresh");
  b.classList.toggle("spinning", !!on);
  b.title = on ? "Refreshing…" : "Refresh — re-fetch log, versions and conflicts";
}
function flashSpin(ms) {
  setSpin(true);
  clearTimeout(spinTimer);
  spinTimer = setTimeout(() => { if (!el("mk-refresh").classList.contains("busy")) setSpin(false); }, ms || 1800);
}

function show(name) {
  screen = name;
  document.querySelectorAll(".mk-screen").forEach((s) => { s.hidden = true; });
  const target = el("mk-screen-" + name);
  if (target) target.hidden = false;
  document.querySelectorAll(".mk-tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  // Native-sidebar selected state: accent color on whatever opened the screen.
  el("mk-gear").classList.toggle("active", name === "settings");
  const helpBtn = document.querySelector('[data-act="help"]');
  if (helpBtn) helpBtn.classList.toggle("active", name === "help");
  el("mk-version").classList.toggle("active", name === "changelog");
  if (name === "changelog") renderReleases();
}

function showErr(msg, kind) {
  // Corner badge ON the refresh button so it is visually tied to the control.
  // warn = theoretically temporary (timeouts); crit = unexpected hard failure.
  const dot = el("mk-err");
  if (!dot) return;
  dot.hidden = false;
  dot.textContent = "";
  dot.className = "mk-errdot " + (kind === "crit" ? "crit" : "warn");
  const t = (kind === "crit" ? "Bridge hard failure: " : "Bridge not reachable: ") + msg + " — click refresh to retry (last checked " + new Date().toLocaleTimeString() + ")";
  dot.title = t;
  el("mk-refresh").title = t;
}
function clearErr() {
  const dot = el("mk-err");
  if (dot) { dot.hidden = true; dot.title = ""; }
  el("mk-refresh").title = "Refresh — re-fetch log, versions and conflicts";
}

// --- update check (GitHub releases; cached ~1h in clientStore) ---
const UPD_KEY = "mikiedi.updates";
function verCmp(a, b) {
]=] .. [=[
  const pa = String(a).split(/[.\-+]/), pb = String(b).split(/[.\-+]/);
  for (let i = 0; i < 3; i++) {
    const x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
    if (x !== y) return x - y;
  }
  return 0;
}
async function loadUpdates(force) {
  if (data.demo) {
    // v0.6.5: the demo release is always one minor version ahead of the
    // running one, so the banner AND the dot both trigger — they read this
    // same value now (the old standalone demo update banners are gone).
    const p = String(data.version || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
    while (p.length < 3) p.push(0);
    const next = "v" + p[0] + "." + (p[1] + 1) + ".0";
    updates = { fetchedAt: Date.now(), releases: [
      { tag: next, name: "Demo release — critical security fix", at: "2026-11-29T00:00:00Z", body: "Demo release note — this entry is fake, shown so the update dot, critical banner and changelog layout can be reviewed." },
      { tag: "v" + (data.version || "0.0.0"), name: "Installed version (demo)", at: "2026-11-28T00:00:00Z", body: "The version currently installed. In demo mode nothing here is fetched from GitHub." },
    ] };
    applyUpdateDot();
    return;
  }
  try {
    const cached = fixArr(await call("clientStore.get", UPD_KEY));
    if (!force && cached && Date.now() - (cached.fetchedAt || 0) < 3600e3) updates = cached;
    if (!updates) {
      const resp = await call("sandboxFetch.fetch", "https://api.github.com/repos/wyattkuhns/Mikiedi/releases?per_page=20");
      const releases = JSON.parse(atob(resp.base64Body || ""));
      updates = { fetchedAt: Date.now(), releases: (Array.isArray(releases) ? releases : []).map((r) => ({ tag: r.tag_name, name: r.name, at: r.published_at, body: r.body })) };
      await call("clientStore.set", UPD_KEY, updates);
    }
  } catch (e) {
    if (!updates && el("mk-err").hidden) {
      // Fetching releases failing is not a bridge failure; only surface it on
      // the changelog screen itself (renderReleases handles the empty case).
    }
  }
  applyUpdateDot();
}
// v0.6.5: ONE source of truth for "is an update available". The boot banner
// and the version-number dot both derive from this, so they can never read
// different values (demo mode used to run them as two independent
// operations — banner from one fake, dot from another). Release-label
// convention: put "critical", "security" or "exploit" in the release title
// or body to make the banner and dot critical.
function isCriticalRelease(rel) {
  const hay = String((rel.tag || "") + " " + (rel.name || "") + " " + (rel.body || "")).toLowerCase();
  return hay.indexOf("critical") >= 0 || hay.indexOf("security") >= 0 || hay.indexOf("exploit") >= 0;
}
function updateAvailable() {
  const rel = asArr(updates && updates.releases)[0];
  if (!rel) return null;
  const latest = String(rel.tag || "").replace(/^v/, "");
  if (!latest || verCmp(latest, data.version || "0.0.0") <= 0) return null;
  return { rel, latest, critical: isCriticalRelease(rel) };
}
function applyUpdateDot() {
  const old = el("mk-updot");
  if (old) old.remove();
  const upd = updateAvailable();
  if (!upd) return;
  const dot = document.createElement("span");
  dot.className = upd.critical ? "mk-dot crit" : "mk-dot";
  dot.id = "mk-updot";
  dot.title = "Update available: v" + upd.latest + " — click to view changelog";
  el("mk-version").appendChild(dot);
}
async function renderReleases() {
  await loadUpdates(false);
  const list = el("mk-releases"), note = el("mk-release-note");
  list.innerHTML = ""; note.textContent = "";
  const rel = asArr(updates && updates.releases);
  if (rel.length === 0) {
    note.innerHTML = "No releases yet — this install runs from the dev branch.<br>Repo releases: <a href='" + esc(data.repo) + "/releases' target='_blank'>" + esc(data.repo) + "/releases</a>";
    return;
  }
  const latestTag = String(rel[0].tag || "").replace(/^v/, "");
  for (const r of rel) {
    const tag = String(r.tag || "").replace(/^v/, "");
    const box = document.createElement("div");
    box.className = "mk-release";
    const when = r.at ? esc(String(r.at).slice(0, 10)) : "";
    const badges = [];
    if (tag === String(data.version || "")) badges.push("<span class='mk-badge current'>installed</span>");
    if (tag === latestTag) badges.push("<span class='mk-badge latest'>latest</span>");
    box.innerHTML = "<div class='mk-release-head'><span class='mk-tag'>v" + esc(tag) + "</span>" +
      "<span class='mk-when'>" + when + "</span>" + badges.join("") + "</div>" +
      (r.body ? "<pre>" + esc(String(r.body).slice(0, 1200)) + "</pre>" : "");
    list.appendChild(box);
  }
}

// --- renderers ---
function renderVersions() {
  const versions = asArr(data.versions);
  const head = el("mk-versions");
  head.textContent = data.slug ? "Versions — " + data.slug : "Versions (open a publishable page to see its history)";
  const undoBox = el("mk-undo");
  undoBox.innerHTML = "";
  const undoBtn = document.createElement("button");
  undoBtn.textContent = "Undo (" + (data.undoCount || 0) + ")";
  undoBtn.disabled = !(data.undoCount > 0);
  undoBtn.addEventListener("click", async () => {
    undoBtn.disabled = true;
    try { await call("editor.invokeCommand", "Mikiedi: Undo current page"); } catch (e) {}
    await refreshData(false);
  });
  const redoBtn = document.createElement("button");
  redoBtn.textContent = "Redo (" + (data.redoCount || 0) + ")";
  redoBtn.disabled = !(data.redoCount > 0);
  redoBtn.addEventListener("click", async () => {
    redoBtn.disabled = true;
    try { await call("editor.invokeCommand", "Mikiedi: Redo current page"); } catch (e) {}
    await refreshData(false);
  });
  undoBox.appendChild(undoBtn);
  undoBox.appendChild(redoBtn);

  const rows = versions.slice().reverse().map((v, idx) => {
    const realIdx = versions.length - 1 - idx;
    const cur = v.hash !== null && v.hash === data.currentHash ? " <span class='mk-current'>·current</span>" : "";
    return "<div class='mk-row' data-hash='" + esc(v.hash || "") + "'><b>v" + realIdx + "</b> · " +
      esc((v.ts || "").replace("T", " ").slice(0, 19)) + " · " + esc(v.op || "") + "/" + esc(v.outcome || "") +
      (v.hash === null ? " · deleted" : "") + cur + "</div>";
  });
  if (versions.length === 0 && data.slug) {
    rows.push("<div class='mk-row'>No recorded versions yet (version retention may be 'never', or the page was never published from here).</div>");
  }
  let box = document.querySelector("#mk-screen-logs .mk-rows");
  if (!box) {
    box = document.createElement("div");
    box.className = "mk-rows";
    head.insertAdjacentElement("afterend", box);
  }
  box.innerHTML = rows.join("");
  box.onclick = (ev) => {
    const row = ev.target.closest(".mk-row");
    if (row && row.dataset.hash !== undefined && data.slug) call("editor.navigate", data.slug);
  };

  const diffs = asArr(data.diffs);
  const selWrap = el("mk-diffsel");
  const diffBox = el("mk-diff");
  if (diffs.length === 0) {
    selWrap.innerHTML = "";
    diffBox.innerHTML = "<div class='dl ctx' style='padding:6px'>No diffs available.</div>";
  } else {
    selWrap.innerHTML = "<select id='mk-diffselect'></select><span>compare</span>";
    const sel = el("mk-diffselect");
    for (const d of diffs) {
      const o = document.createElement("option");
      o.value = d.label; o.textContent = d.label;
      sel.appendChild(o);
    }
    const renderDiff = () => {
      const d = diffs.find((x) => x.label === sel.value);
      const out = [];
      if (!d) { diffBox.innerHTML = "<div class='dl ctx' style='padding:6px'>No diffs available.</div>"; return; }
      out.push("<div class='hdr'>@@ " + esc(d.label) + " @@</div>");
      for (const h of d.hunks || []) {
        out.push("<div class='hdr'>@@ -" + h.aStart + " +" + h.bStart + " @@</div>");
        for (const l of h.lines || []) {
          const sign = l.type === "add" ? "+" : l.type === "del" ? "-" : " ";
          out.push("<div class='dl " + l.type + "'>" + sign + " " + esc(l.text) + "</div>");
        }
      }
      diffBox.innerHTML = out.join("");
    };
    sel.addEventListener("change", renderDiff);
    renderDiff();
  }
}

function renderLog() {
  const logBox = el("mk-log");
  const logRows = ["<table><tbody>"];
  for (const e of asArr(data.entries).slice().reverse()) {
    const det = esc(e.detail || "").slice(0, 90);
    logRows.push("<tr data-slug='" + esc(e.slug || "") + "'>" +
      "<td>" + esc((e.at || "").slice(5, 19).replace("T", " ")) + "</td>" +
      "<td>" + esc(e.op || "") + "</td>" +
      "<td>" + esc(e.slug || "") + "</td>" +
      "<td class='out-" + esc(e.outcome || "") + "'>" + esc(e.outcome || "") + "</td>" +
      "<td>" + det + "</td></tr>");
  }
  logRows.push("</tbody></table>");
  logBox.innerHTML = logRows.join("");
  logBox.onclick = (ev) => {
    const row = ev.target.closest("tr");
    const slug = row && row.dataset.slug;
    if (slug) call("editor.navigate", slug);
  };
}

function setConflictBadge(n) {
  // Corner badge on the Conflicts tab: count 1..9, "9+" above that.
  const badge = el("mk-confcount");
  if (!badge) return;
  if (n > 0) {
    badge.hidden = false;
    badge.textContent = n > 9 ? "9+" : String(n);
    const t = n === 1 ? "1 unresolved conflict — open the Conflicts tab" : n + " unresolved conflicts — open the Conflicts tab";
    badge.title = t;
    badge.parentElement.title = t;
  } else {
    badge.hidden = true;
    badge.textContent = "";
    badge.title = "";
    badge.parentElement.title = "Conflicts — pages that changed in Cadet since this space last saw them";
  }
}

function renderConflicts() {
  const list = el("mk-conflict-list");
  const conflicts = asArr(data.conflicts);
  setConflictBadge(conflicts.length);
  if (conflicts.length === 0) {
    list.innerHTML = "<div class='mk-note'>No unresolved conflicts.</div>";
    return;
  }
  list.innerHTML = "";
  for (const c of conflicts) {
    const box = document.createElement("div");
    box.className = "mk-conflict";
    box.id = "mk-conflict-" + c.slug;
    box.innerHTML = "<div class='mk-conflict-head'><span class='mk-conflict-slug'>" + esc(c.slug) + "</span>" +
      "<span class='mk-conflict-at'>" + esc(c.at || "") + "</span></div>" +
      "<div class='mk-btns'><button data-a='keep-cadet'>Keep Cadet's</button><button data-a='publish-sb' class='mk-primary'>Publish this space's</button></div>";
    box.querySelector(".mk-conflict-slug").addEventListener("click", () => call("editor.navigate", c.slug));
    box.querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const r = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel resolve", [c.slug, b.dataset.a]));
        if (r && r.ok === false) await call("editor.flashNotification", "Mikiedi: " + (r.err || "resolve failed"));
        else await call("editor.flashNotification", "Mikiedi: conflict resolved (" + b.dataset.a + ")");
      } catch (e) {
        await call("editor.flashNotification", "Mikiedi: " + (e && e.message ? e.message : "resolve failed"));
      }
      await refreshData(false);
    }));
    list.appendChild(box);
  }
}

function renderSettings() {
  const s = data.settings || {};
  const units = ["seconds", "minutes", "hours", "days", "years", "forever", "never"];
  const unitOpts = (cur) => units.map((u) => "<option" + (u === cur ? " selected" : "") + ">" + u + "</option>").join("");
  el("mk-form").innerHTML =
    "<div class='mk-field'><label>Bridge URL</label><input type='text' id='mk-set-url' value='" + esc(s.bridgeUrl || "") + "' placeholder='https://…/webhooks/plugins/mikiedi/bridge'><div class='mk-hint'>The Cadet bridge ingress endpoint this space publishes through.</div></div>" +
    "<div class='mk-field'><label>Bridge token</label><input type='password' id='mk-set-token' value='' placeholder='unchanged — leave blank to keep'><div class='mk-hint'>Write-only: the stored token is never shown back.</div></div>" +
    "<div class='mk-field'><label>Pull exclusions (comma-separated slug prefixes)</label><input type='text' id='mk-set-excl' value='" + esc(s.pullExclusions || "") + "'><div class='mk-hint'>Slugs and prefixes the Pull command will not fetch.</div></div>" +
    "<div class='mk-field'><label>Auto-refresh after publish</label><div class='mk-check'><input type='checkbox' id='mk-set-refresh'" + (s.autoRefresh ? " checked" : "") + "><span>Pull the refreshed page after each state-changing operation</span></div></div>" +
    "<div class='mk-field'><label>Draft tab</label><div class='mk-check'><input type='checkbox' id='mk-set-dup'" + (s.draftDupAlways ? " checked" : "") + "><span>Always show the top page selector (Show N items / pager)</span></div><div class='mk-hint'>Off: the duplicate selector at the top appears only while the bottom one is scrolled out of view.</div></div>" +
    "<div class='mk-field'><label>Queue namespace prefix</label><input type='text' id='mk-set-prefix' value='" + esc(s.prefix == null ? "Cadet" : s.prefix) + "' placeholder='Cadet'><div class='mk-hint'>This space's Mikiedi pages live under &lt;prefix&gt;/&lt;name&gt; (e.g. Cadet/wyatt); Cadet memory slugs are untouched. Empty disables the prefix. Saving a change renames the space's pages after you confirm.</div></div>" +
    "<div class='mk-field'><label>Log retention</label><div class='mk-row3'><input type='number' id='mk-set-la' min='1' value='" + esc(s.logRetentionAmount || "30") + "'><select id='mk-set-lu'>" + unitOpts(s.logRetentionUnit || "days") + "</select></div><div class='mk-hint'>How long the Cadet side keeps the operation log. 'never' stops recording new entries.</div></div>" +
    "<div class='mk-field'><label>Version retention</label><div class='mk-row3'><input type='number' id='mk-set-va' min='1' value='" + esc(s.versionRetentionAmount || "90") + "'><select id='mk-set-vu'>" + unitOpts(s.versionRetentionUnit || "forever") + "</select></div><div class='mk-hint'>How long full page versions are kept (diffs, undo/redo). 'never' disables undo/redo.</div></div>" +
    "<div class='mk-btns'><button type='submit' class='mk-primary' id='mk-set-save'>Save</button></div>";
  el("mk-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = el("mk-set-save");
    btn.disabled = true;
    const fields = [
      ["bridgeUrl", el("mk-set-url").value.trim()],
      ["pullExclusions", el("mk-set-excl").value],
      ["autoRefresh", el("mk-set-refresh").checked],
      ["draftDupAlways", el("mk-set-dup").checked],
      ["logRetentionAmount", el("mk-set-la").value],
      ["logRetentionUnit", el("mk-set-lu").value],
      ["versionRetentionAmount", el("mk-set-va").value],
      ["versionRetentionUnit", el("mk-set-vu").value],
    ];
    try {
      for (const [k, v] of fields) await call("config.persist", "mikiedi." + k, v);
      const tok = el("mk-set-token").value.trim();
      if (tok) await call("config.persist", "mikiedi.bridgeToken", tok);
      // v0.6.8: namespace prefix. ABSENT config = never configured (the
      // field pre-filled the default); empty string = explicitly disabled.
      // A change confirms first with the page count the remap WILL report,
      // renames with flash-progress, then persists — cancel keeps the old
      // prefix (and does not persist a half-applied mapping).
      const rawP = el("mk-set-prefix").value.trim().replace(/\/+$|\s+/g, "");
      const curP = s.prefix == null ? "" : s.prefix;
      if (rawP !== curP) {
        const plan = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel prefix plan", [rawP]));
        const n = plan && plan.count ? plan.count : 0;
        const label = rawP === "" ? "bare page names (no prefix)" : "'" + rawP + "/'";
        let go = true;
        if (n > 0) {
          go = await new Promise((res) => openDialog(
            "<div>Rename <b>" + n + "</b> Mikiedi page" + (n === 1 ? "" : "s") + " to " + label + "?</div>" +
            "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>Only this space's pages move — Cadet memory is untouched. Progress shows as notifications while it runs; the summary reports how many pages were remapped. Reload the page open in the editor afterwards.</div>",
            [
              { label: "Cancel", cb: () => res(false) },
              { label: "Rename", primary: true, cb: () => res(true) },
            ]
          ));
        }
        if (go) {
          const r = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel prefix apply", [rawP]));
          if (r && r.ok === false) {
            await call("editor.flashNotification", "Mikiedi: prefix remap failed — " + (r.err || "unknown"), "warning");
          } else {
            await call("editor.flashNotification", "Mikiedi: remapped " + ((r && r.moved) || 0) + " of " + ((r && r.total) || 0) + " pages" +
              (r && r.skipped ? " (" + r.skipped + " skipped — target already existed)" : "") +
              (r && r.failed ? " — " + r.failed + " FAILED" : ""));
          }
          await call("config.persist", "mikiedi.prefix", rawP);
        } else {
          await call("editor.flashNotification", "Mikiedi: prefix unchanged (rename cancelled)");
        }
      }
      await call("editor.flashNotification", "Mikiedi: settings saved");
      await refreshData(false);
    } catch (e) {
      await call("editor.flashNotification", "Mikiedi: saving failed — " + (e && e.message ? e.message : e));
    }
    btn.disabled = false;
  });
}

// --- v0.6 Draft tab: pages changed but not yet published --------------------
// Per-session UI state (survives refreshes within this panel's lifetime).
const draftState = {
  filter: "",
  pageSize: 10,
  page: 0,
  checked: {},     // slug -> checked
  expanded: {},    // slug -> expanded
  mode: {},        // slug -> "content" | "meta"
  only: {},        // slug -> only-show-changes
  heights: {},     // slug -> user-resized diff height (px)
  curSlug: null,   // v0.6.2: the LIVE page being viewed (polled, not the stale payload slug)
  manualExpand: {}, // slug -> the user explicitly expanded this row (auto-collapse spares it)
  manualCollapse: {}, // slug -> the user explicitly collapsed this row (auto-expand spares it)
};

const draftEsc = esc;

function fuzzyScore(needle, hay) {
  if (!needle) return 1;
  const n = needle.toLowerCase(), h = hay.toLowerCase();
  let score = 0, i = 0, streak = 0;
  for (let j = 0; j < h.length && i < n.length; j++) {
    if (h[j] === n[i]) {
      i++;
      streak++;
      score += 2 + streak;
      if (j === 0 || " \t-_./#>".includes(h[j - 1])) score += 3;
    } else streak = 0;
  }
  return i === n.length ? score : 0;
}

function draftContentMatches(d, needle) {
  const hunks = asArr(d.contentHunks).concat(asArr(d.metaHunks));
  for (const h of hunks) for (const l of asArr(h.lines)) {
    if (fuzzyScore(needle, l.text || "") > 0) return true;
  }
  return false;
}

// Filtered + A-Z sorted rows (fuzzy: title matches first, content after).
function draftRows() {
  const all = asArr(data.drafts).slice().sort((a, b) => String(a.slug || "").localeCompare(String(b.slug || "")));
  const needle = draftState.filter.trim();
  if (!needle) return all;
  const titleHits = [], contentHits = [];
  for (const d of all) {
    const ts = fuzzyScore(needle, String(d.slug || ""));
    if (ts > 0) { d.__score = ts; titleHits.push(d); }
    else if (draftContentMatches(d, needle)) contentHits.push(d);
  }
  titleHits.sort((a, b) => (b.__score - a.__score) || String(a.slug || "").localeCompare(String(b.slug || "")));
  return titleHits.concat(contentHits);
}

// v0.6.7: the change map is ALWAYS five vertical pills, one per FIFTH OF THE
// ENTIRE PAGE (the engine maps adds by new-page position and dels by
// old-page position; metadata is ignored). Only three states exist now:
// green = additions dominate, red = deletions dominate (a tie defaults to
// removed), faint grey = unchanged. No grey/mixed state any more; rows with
// no content diff at all show five faint pills.
function draftLedHtml(pills) {
  const arr = asArr(pills).slice(0, 5);
  while (arr.length < 5) arr.push("off");
  let s = "<span class='mk-ledbox' title='Change map: one pill per fifth of the page (green = additions, red = deletions, faint = unchanged)'>";
  for (const v of arr) {
    s += "<i class='mk-led " + (v === "add" ? "add" : v === "del" ? "del" : "off") + "'></i>";
  }
  return s + "</span>";
}

const CHIP_ARROW = "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><path d='m9 18 6-6-6-6'/></svg>";

function draftCounts(d, mode) {
  const hunks = mode === "meta" ? asArr(d.metaHunks) : asArr(d.contentHunks);
  let adds = 0, dels = 0;
  for (const h of hunks) for (const l of asArr(h.lines)) {
    if (l.type === "add") adds++;
    else if (l.type === "del") dels++;
  }
  return { adds, dels };
}

// Diff body: sign, text, line number on the right.
function draftDiffHtml(d, mode) {
  if (d.hunksOmitted) {
    return "<div class='dl2 empty'>Diff text omitted for this row — the current changeset is large. Refresh after clearing the backlog to review it here.</div>";
  }
  const hunks = mode === "meta" ? asArr(d.metaHunks) : asArr(d.contentHunks);
  const only = draftState.only[d.slug];
  const out = [];
  let shown = 0;
  for (const h of hunks) for (const l of asArr(h.lines)) {
    const isCtx = !l.type || l.type === "ctx" || l.type === "context";
    if (only && isCtx) continue;
    const sign = l.type === "add" ? "+" : l.type === "del" ? "−" : " ";
    const ln = l.type === "del" ? l.a : l.b;
    out.push("<div class='dl2 " + (isCtx ? "ctx" : draftEsc(l.type)) + "'>" +
      "<span class='sg'>" + sign + "</span>" +
      "<span class='tx'>" + (draftEsc(l.text || "") || "&nbsp;") + "</span>" +
      "<span class='ln'>" + draftEsc(String(ln == null ? "" : ln)) + "</span></div>");
    shown++;
  }
  if (!shown) return "<div class='dl2 empty'>Nothing to show.</div>";
  return out.join("");
}

function draftChipHtml(d) {
  const slug = draftEsc(d.slug);
  if (d.status === "conflict") {
    return "<span class='mk-chip conflict' data-chip='" + slug + "' title='" + draftEsc(d.detail || "conflict") + "'>conflict" + CHIP_ARROW + "</span>";
  }
  if (d.status === "error") {
    return "<span class='mk-chip error' data-chip='" + slug + "' title='" + draftEsc(d.detail || "error") + "'>error" + CHIP_ARROW + "</span>";
  }
  // Queued deletions carry no chip anymore (v0.6.5): the row itself is the
  // indicator — struck-through grey title on a lightly greyed-out row.
  // The "new" chip is gone (v0.6.4): everything in this list is by
  // definition unpublished, so a per-row "new" badge carried no signal.
  return "";
}

function selectedSlugs() {
  return draftRows().filter((d) => draftState.checked[d.slug]).map((d) => d.slug);
}

function updateDraftButtons(rows) {
  const sel = selectedSlugs();
  const pub = el("mk-draft-publish");
  const rev = el("mk-draft-revert");
  pub.textContent = sel.length > 0 ? "Publish (" + sel.length + ")" : "Publish";
  pub.disabled = sel.length === 0;
  rev.disabled = sel.length === 0;
  const allBox = el("mk-draft-all");
  if (allBox) {
    const n = rows.filter((d) => draftState.checked[d.slug]).length;
    allBox.checked = rows.length > 0 && n === rows.length;
    allBox.indeterminate = n > 0 && n < rows.length;
  }
}

function updateDraftPager(total) {
  const ps = Math.max(1, draftState.pageSize);
  const maxPage = Math.max(0, Math.ceil(total / ps) - 1);
  if (draftState.page > maxPage) draftState.page = maxPage;
  if (draftState.page < 0) draftState.page = 0;
  for (const suffix of ["", "-dup"]) {
    const pill = el("mk-draft-pageno" + suffix);
    const prev = el("mk-draft-prev" + suffix);
    const next = el("mk-draft-next" + suffix);
    if (pill) pill.textContent = String(total === 0 ? 0 : draftState.page + 1);
    if (prev) prev.disabled = draftState.page <= 0;
    if (next) next.disabled = draftState.page >= maxPage;
  }
}

// The duplicated show/pager row (item: keep the controls reachable on a long
// list) shows only when the BOTTOM selector is not visible without scrolling
// — a short list needs no duplicate, and scrolling down far enough to see the
// bottom selector hides the top one again (v0.6.2: re-evaluated on scroll).
function updateDraftDupRow() {
  const dup = el("mk-draft-foot-dup");
  const body = document.querySelector(".mk-body");
  const foot = document.querySelector("#mk-screen-draft > .mk-draft-foot:not(.mk-draft-foot-dup)");
  if (!dup || !body || !foot) { if (dup) dup.hidden = true; return; }
  if ((data.settings || {}).draftDupAlways) { dup.hidden = false; return; }
  // Viewport-coordinate test, so it tracks the live scroll position: the top
  // selector appears exactly when the bottom one is out of view. v0.6.7
  // (Wyatt): it also STAYS once the list overflows its scroll box at all —
  // as long as any page's length calls for it, navigating to a far page
  // never randomly hides the top selector just because the bottom one
  // happens to be in view at that scroll position.
  const br = body.getBoundingClientRect();
  const fr = foot.getBoundingClientRect();
  dup.hidden = !(fr.bottom > br.bottom + 2 || body.scrollHeight > body.clientHeight + 2);
}

function renderDraft() {
  const box = el("mk-draft-list");
  const slugNow = draftState.curSlug || data.slug;
  // The page the user is viewing: highlighted + auto-expanded. The live
  // tracker (syncCurrentPage) owns expansion/collapse on navigation; this
  // only guarantees the highlight class matches the tracked slug.
  const present = new Set(asArr(data.drafts).map((d) => d.slug));
  for (const k of Object.keys(draftState.checked)) if (!present.has(k)) delete draftState.checked[k];
  for (const k of Object.keys(draftState.expanded)) if (!present.has(k)) delete draftState.expanded[k];

  const rows = draftRows();
  const ps = Math.max(1, draftState.pageSize);
  const pageRows = rows.slice(draftState.page * ps, draftState.page * ps + ps);

  const out = [];
  out.push(
    "<div class='mk-draft-row thead'>" +
    "<label class='mk-draft-check'><input type='checkbox' id='mk-draft-all'><span>Select all</span></label>" +
    "<span style='flex:1'></span>" +
    "<span class='mk-draft-toggles'><button class='mk-mini' id='mk-draft-expand'>Expand all <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.75' stroke-linecap='round' stroke-linejoin='round'><path d='m6 9 6 6 6-6'/></svg></button><button class='mk-mini' id='mk-draft-collapse'>Collapse all <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.75' stroke-linecap='round' stroke-linejoin='round'><path d='m18 15-6-6-6 6'/></svg></button></span>" +
    "</div>"
  );
  for (const d of pageRows) {
    const slug = draftEsc(d.slug);
    const isCurrent = slugNow && d.slug === slugNow;
    const isDeleted = d.status === "deleted";
    const isNew = d.status === "new";
    const isQueued = d.status === "queued";
    // v0.6.7 row badges (Wyatt): a highlighter-green dot with a + marks
    // pages created here but never published (and queued adds); a red dot
    // with a − marks queued deletions. Sits between the checkbox and name.
    const dot = isDeleted
      ? "<span class='mk-dotbadge del' title='Queued for deletion — publishing this row removes it from Cadet memory'>&minus;</span>"
      : (isNew || isQueued)
        ? "<span class='mk-dotbadge add' title='" + (isNew ? "Created here — never published to Cadet memory" : "Queued for publish") + "'>+</span>"
        : "";
    const rvTitle = isNew ? "Remove from the queue" : isDeleted ? "Restore the deleted page" : isQueued ? "Remove from the draft queue" : "Revert to the version on file";
    out.push("<div class='mk-draft-row" + (isCurrent ? " current" : "") + (isDeleted ? " qdel" : "") + (isNew ? " mk-new" : "") + (isQueued ? " mk-queued" : "") + "' data-r='" + slug + "'>" +
      "<label class='mk-draft-check'><input type='checkbox' data-c='" + slug + "'" + (draftState.checked[d.slug] ? " checked" : "") + "></label>" +
      dot +
      "<span class='mk-draft-name' data-n='" + slug + "' title='" + slug + "'>" + slug + "</span>" +
      "<span class='mk-draft-tail'>" +
      draftChipHtml(d) +
      draftLedHtml(d.pills) +
      "<button class='mk-icon mk-rvbtn' data-rv='" + slug + "' title='" + rvTitle + "'><svg viewBox='0 0 24 24' width='13' height='13' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M5 12h14'/></svg></button>" +
      "<button class='mk-icon mk-ebtn' data-e='" + slug + "' title='" + (draftState.expanded[d.slug] ? "Collapse" : "Expand") + " diff'><svg viewBox='0 0 24 24' width='13' height='13' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>" + (draftState.expanded[d.slug] ? "<path d='m18 15-6-6-6 6'/>" : "<path d='m9 18 6-6-6-6'/>") + "</svg></button>" +
      "</span>" +
      "</div>");
    if (draftState.expanded[d.slug]) {
      const mode = draftState.mode[d.slug] || "content";
      const hasMeta = Boolean(d.hasMeta);
      const effMode = mode === "meta" && !hasMeta ? "content" : mode;
      const counts = draftCounts(d, effMode);
      const net = counts.adds - counts.dels;
      const h = draftState.heights[d.slug] || 150;
      out.push("<div class='mk-draft-diffwrap' data-w='" + slug + "'>" +
        "<div class='mk-draft-sumline'><span class='mk-draft-sum'>" +
        "<span class='mk-pos'>+" + counts.adds + "</span>/<span class='mk-neg'>-" + counts.dels + "</span>" +
        ", net " + (net >= 0 ? "+" : "") + net +
        ((effMode === "content" && d.contentTruncated) || (effMode === "meta" && d.metaTruncated) ? " · diff truncated" : "") +
        "</span></div>" +
        "<div class='mk-diff2' data-d='" + slug + "' style='height:" + h + "px'>" + draftDiffHtml(d, effMode) + "</div>" +
        "<div class='mk-diff-foot'>" +
        // v0.6.7 (Wyatt): a page with no frontmatter gets no tab selector at
        // all — the content diff is the only view there is.
        (hasMeta
          ? "<span class='mk-seg' data-s='" + slug + "'>" +
          "<button data-m='content'" + (effMode === "content" ? " class='active'" : "") + ">Content</button>" +
          // v0.6.5: an accent dot on the Metadata tab whenever the diff alters
          // frontmatter. Deliberately sticky — no view-tracking to hide it.
          "<button data-m='meta'" + (effMode === "meta" ? " class='active'" : "") + ">Metadata" + ((draftCounts(d, "meta").adds + draftCounts(d, "meta").dels) > 0 ? "<span class='mk-dot'></span>" : "") + "</button>" +
          "</span>"
          : "") +
        "<label class='mk-draft-only'><input type='checkbox' data-o='" + slug + "'" + (draftState.only[d.slug] ? " checked" : "") + "><span>Only show changes</span></label>" +
        "</div></div>");
    }
  }
  box.innerHTML = out.join("");
  updateDraftPager(rows.length);
  updateDraftButtons(rows);
  updateDraftDupRow();
}

async function draftPublishSelected() {
  const slugs = selectedSlugs();
  if (!slugs.length) return;
  // v0.6.4: rows the drafts engine marked as queued deletions take the
  // delete path, not the publish path — and deletions always confirm first,
  // because publishing one removes the page from Cadet memory.
  const bySlug = new Map(asArr(data.drafts).map((d) => [d.slug, d]));
  const pubSlugs = [], delSlugs = [];
  for (const s of slugs) {
    if (((bySlug.get(s) || {}).status) === "deleted") delSlugs.push(s); else pubSlugs.push(s);
  }
  if (delSlugs.length) {
    const n = delSlugs.length;
    openDialog(
      "<div>Publish selection: <b>" + pubSlugs.length + "</b> edit" + (pubSlugs.length === 1 ? "" : "s") + " and <b>" + n + "</b> queued deletion" + (n === 1 ? "" : "s") + ".</div>" +
      "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>Deletions remove the page from Cadet memory. Each one is CAS-guarded: it only goes through if Cadet's page still matches what the bridge last saw, and the current copy is snapshotted first.</div>",
      [
        { label: "Cancel" },
        { label: "Publish", danger: true, cb: () => draftPublishRun(pubSlugs, delSlugs) },
      ]
    );
    return;
  }
  await draftPublishRun(pubSlugs, delSlugs);
}

async function draftPublishRun(pubSlugs, delSlugs) {
  const pub = el("mk-draft-publish");
  pub.disabled = true;
  const total = pubSlugs.length + delSlugs.length;
  try {
    const r = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel drafts publish", [{ publish: pubSlugs, del: delSlugs }]));
    if (r && r.ok === false) await call("editor.flashNotification", "Mikiedi: " + (r.err || "publish failed"));
    else {
      const n = r && r.published != null ? r.published : total;
      const dn = r && r.deleted != null ? r.deleted : 0;
      const errs = r && r.errors ? asArr(r.errors) : [];
      let msg = "Mikiedi: publishing " + n + " page" + (n === 1 ? "" : "s");
      if (dn) msg += ", deleting " + dn;
      if (errs.length) msg += " — " + errs.join("; ");
      await call("editor.flashNotification", msg + "…");
    }
  } catch (e) {
    await call("editor.flashNotification", "Mikiedi: " + (e && e.message ? e.message : "publish failed"));
  }
  for (const s of pubSlugs.concat(delSlugs)) delete draftState.checked[s];
  await refreshData(true);
}

function draftRevertSelected() {
  const slugs = selectedSlugs();
  if (!slugs.length) return;
  const list = slugs.map((s) => "<b>" + draftEsc(s) + "</b>").join(", ");
  openDialog(
    "<div>Revert " + (slugs.length === 1 ? "<b>" + draftEsc(slugs[0]) + "</b>" : slugs.length + " pages (" + list + ")") + " to the version on file?</div>" +
    "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>Unpublished local edits to these pages will be lost. This restores what SilverBullet has on file — the pre-edit state, never a sync. Cadet is not written.</div>",
    [
      { label: "Cancel" },
      { label: "Revert", danger: true, cb: async () => {
        try {
          const r = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel drafts revert", slugs));
          if (r && r.ok === false) await call("editor.flashNotification", "Mikiedi: " + (r.err || "revert failed"));
          else {
            const n = r && r.reverted ? asArr(r.reverted).length : 0;
            const errs = r && r.errors ? asArr(r.errors) : [];
            await call("editor.flashNotification", "Mikiedi: reverted " + n + " page" + (n === 1 ? "" : "s") + (errs.length ? " — " + errs.join("; ") : ""));
          }
        } catch (e) {
          await call("editor.flashNotification", "Mikiedi: " + (e && e.message ? e.message : "revert failed"));
        }
        for (const s of slugs) delete draftState.checked[s];
        await refreshData(true);
      } },
    ]
  );
}

// v0.6.2: the row-level button reverts ONE page to the on-file state (it used
// to merely hide the row). The prompt shows the change counts the revert will
// discard, straight from the row's diff.
function draftRevertOne(slug) {
  const d = asArr(data.drafts).find((x) => x.slug === slug);
  let adds = 0, dels = 0;
  for (const mode of ["content", "meta"]) {
    if (mode === "meta" && !(d && d.hasMeta)) continue;
    const c = draftCounts(d, mode);
    adds += c.adds;
    dels += c.dels;
  }
  // A queued-deletion row reverts by restoring the deleted page locally.
  const counts = d && d.status === "deleted"
    ? "This restores the deleted page (<b>+" + dels + "</b> lines) to this space."
    : adds || dels
      ? "This will discard <b>+" + adds + "</b>/<b>-" + dels + "</b> draft changes."
      : "This discards the draft changes on this page.";
  const head = d && d.status === "deleted"
    ? "<div>Restore deleted <b>" + draftEsc(slug) + "</b> to this space?</div>"
    : "<div>Revert <b>" + draftEsc(slug) + "</b> to the version on file?</div>";
  openDialog(
    head +
    "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>" + counts + " The page returns to its pre-edit state — what SilverBullet has on file, never a sync.</div>",
    [
      { label: "Cancel" },
      { label: "Revert", danger: true, cb: async () => {
        try {
          const r = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel drafts revert", [slug]));
          if (r && r.ok === false) await call("editor.flashNotification", "Mikiedi: " + (r.err || "revert failed"));
          else {
            const errs = r && r.errors ? asArr(r.errors) : [];
            await call("editor.flashNotification", errs.length ? "Mikiedi: revert failed — " + errs.join("; ") : "Mikiedi: reverted '" + slug + "' to the on-file state");
          }
        } catch (e) {
          await call("editor.flashNotification", "Mikiedi: " + (e && e.message ? e.message : "revert failed"));
        }
        delete draftState.checked[slug];
        await refreshData(true);
      } },
    ]
  );
}

// v0.6.7 (Wyatt): the button next to the chevron means REMOVE for pages
// created here but never published, and UNQUEUE for pages added to the
// draft queue. Remove tells Mikiedi the page isn't part of the memory after
// all: the row is dismissed (it returns if the page changes again) and the
// SilverBullet page stays untouched. Unqueue drops the queue intent.
function draftRemoveOne(slug, status) {
  const queued = status === "queued";
  openDialog(
    queued
      ? "<div>Remove <b>" + draftEsc(slug) + "</b> from the draft queue?</div>" +
        "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>The page stops being queued for publish. Nothing is written or deleted.</div>"
      : "<div>Remove <b>" + draftEsc(slug) + "</b> from the queue?</div>" +
        "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>The page stays in SilverBullet untouched — this only tells Mikiedi it isn't part of the memory. If the page changes again it reappears here.</div>",
    [
      { label: "Cancel" },
      { label: "Remove", danger: true, cb: async () => {
        try {
          const cmd = queued ? "Mikiedi: Panel drafts unqueue" : "Mikiedi: Panel drafts clear";
          const r = fixArr(await call("editor.invokeCommand", cmd, [slug]));
          if (r && r.ok === false) await call("editor.flashNotification", "Mikiedi: " + (r.err || "remove failed"));
          else await call("editor.flashNotification", "Mikiedi: removed '" + slug + "'" + (queued ? " from the draft queue" : " from the queue"));
        } catch (e) {
          await call("editor.flashNotification", "Mikiedi: " + (e && e.message ? e.message : "remove failed"));
        }
        delete draftState.checked[slug];
        await refreshData(true);
      } },
    ]
  );
}

// --- v0.6.2: live current-page tracking -------------------------------------
// The payload's data.slug is a snapshot taken when the panel data was built,
// so the highlight went stale (or wrong) as soon as the user navigated. Ask
// the editor directly instead, and react to navigation: auto-expand the
// highlighted row, auto-collapse the one left behind (unless the user
// expanded it manually), and page the list to wherever the row lives.
function isBridgeSlug(name) {
  if (!name || typeof name !== "string") return false;
  if (/^Library\//.test(name) || /^Mikiedi\//.test(name) || name === "CONFIG" || name === "Mikiedi") return false;
  return true;
}

async function syncCurrentPage() {
  let name = null;
  try {
    name = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel current page"));
  } catch (e) { return; }
  if (typeof name !== "string" || name === "") name = null;
  if (!isBridgeSlug(name)) name = null;
  const prev = draftState.curSlug;
  if (prev === name) return;
  // Leaving a page: auto-collapse it unless the user expanded it by hand.
  const listed = asArr(data.drafts).some((d) => d.slug === prev);
  if (prev && listed && draftState.expanded[prev] && !draftState.manualExpand[prev]) {
    delete draftState.expanded[prev];
  }
  draftState.curSlug = name;
  if (!name) { renderDraft(); return; }
  // Arriving on a page: auto-expand its row (unless the user collapsed it by
  // hand) and jump the pager to its page.
  const row = asArr(data.drafts).find((d) => d.slug === name);
  if (row) {
    if (!draftState.expanded[name] && !draftState.manualCollapse[name]) draftState.expanded[name] = true;
    const rows = draftRows();
    const idx = rows.findIndex((d) => d.slug === name);
    if (idx >= 0) {
      const target = Math.floor(idx / Math.max(1, draftState.pageSize));
      if (target !== draftState.page) draftState.page = target;
    }
  }
  renderDraft();
  // Bring the highlighted row into view even when the pager didn't move.
  requestAnimationFrame(() => {
    const elr = document.querySelector(".mk-draft-row.current");
    if (elr && elr.scrollIntoView) elr.scrollIntoView({ block: "nearest" });
  });
}

function draftChipClick(slug, status) {
  if (status === "conflict") {
    show("conflicts");
    const row = document.getElementById("mk-conflict-" + slug);
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.add("flash");
      setTimeout(() => row.classList.remove("flash"), 2200);
    }
    return;
  }
  // Error / queued-deletion chip: the standard dialogue. v0.6.5: OK is the
  // rightmost accent affirmative; "Open page" (when the page still exists)
  // is the grey alternative to its left. The deleted flavor used to pass a
  // second OK-shaped button here — that was the duplicate-OK bug.
  const d = asArr(data.drafts).find((x) => x.slug === slug);
  const detail = d && d.detail ? draftEsc(d.detail) : "The last operation on this page failed.";
  const head = status === "deleted"
    ? "<div><b>" + draftEsc(slug) + "</b> is a queued deletion.</div>"
    : "<div><b>" + draftEsc(slug) + "</b> was sent back to drafts.</div>";
  openDialog(
    head +
    "<div style='margin-top:8px;color:var(--subtle-color,#777);font-size:12px'>" + detail + "</div>",
    status === "deleted"
      ? [{ label: "OK", primary: true }]
      : [{ label: "Open page", cb: () => call("editor.navigate", slug) }, { label: "OK", primary: true }]
  );
}

// Static Draft controls: header inputs, pager, action buttons, list delegation.
function wireDraft() {
  const df = el("mk-draft-filter");
  df.addEventListener("input", () => { draftState.filter = df.value; draftState.page = 0; renderDraft(); });
  const dsz = el("mk-draft-size");
  const dszDup = el("mk-draft-size-dup");
  const applySize = (v) => {
    const n = Math.max(1, Math.min(200, parseInt(v, 10) || 10));
    dsz.value = String(n);
    if (dszDup) dszDup.value = String(n);
    draftState.pageSize = n;
    draftState.page = 0;
    renderDraft();
  };
  dsz.addEventListener("change", () => applySize(dsz.value));
  if (dszDup) dszDup.addEventListener("change", () => applySize(dszDup.value));
  for (const suffix of ["", "-dup"]) {
    const prev = el("mk-draft-prev" + suffix);
    const next = el("mk-draft-next" + suffix);
    if (prev) prev.addEventListener("click", () => { if (draftState.page > 0) { draftState.page--; renderDraft(); } });
    if (next) next.addEventListener("click", () => { draftState.page++; renderDraft(); });
  }
  el("mk-draft-publish").addEventListener("click", draftPublishSelected);
  el("mk-draft-revert").addEventListener("click", draftRevertSelected);
  // The top selector tracks the bottom one's visibility as the panel scrolls.
  const draftBody = document.querySelector(".mk-body");
  if (draftBody) draftBody.addEventListener("scroll", () => requestAnimationFrame(updateDraftDupRow), { passive: true });

  const list = el("mk-draft-list");
  list.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.id === "mk-draft-all") {
      const rows = draftRows();
      for (const d of rows) { if (t.checked) draftState.checked[d.slug] = true; else delete draftState.checked[d.slug]; }
      renderDraft();
      return;
    }
    if (t.dataset && t.dataset.c) {
      if (t.checked) draftState.checked[t.dataset.c] = true; else delete draftState.checked[t.dataset.c];
      updateDraftButtons(draftRows());
      return;
    }
    if (t.dataset && t.dataset.o) {
      draftState.only[t.dataset.o] = t.checked;
      renderDraft();
      return;
    }
  });
  list.addEventListener("click", (ev) => {
    const t = ev.target.closest("[data-e],[data-rv],[data-chip],[data-n],[data-m],[data-r],#mk-draft-expand,#mk-draft-collapse");
    if (!t) return;
    if (t.id === "mk-draft-expand" || t.id === "mk-draft-collapse") {
      const on = t.id === "mk-draft-expand";
      for (const d of draftRows()) {
        draftState.expanded[d.slug] = on;
        if (on) delete draftState.manualCollapse[d.slug];
        else { draftState.manualCollapse[d.slug] = true; delete draftState.manualExpand[d.slug]; }
      }
      if (!on) draftState.manualExpand = {};
      renderDraft();
      return;
    }
    if (t.dataset.m) {
      // Segmented control: the button carries data-m, the group data-s.
      const seg = t.closest(".mk-seg");
      if (seg && seg.dataset.s) {
        draftState.mode[seg.dataset.s] = t.dataset.m;
        renderDraft();
      }
      return;
    }
    const slug = t.dataset.e || t.dataset.rv || t.dataset.chip || t.dataset.n || t.dataset.r;
    if (t.dataset.rv) {
      // v0.6.7: the same button now means three things — revert for changed
      // rows, REMOVE (dismiss) for pages created here but never published,
      // and unqueue for queued pages.
      const rd = asArr(data.drafts).find((x) => x.slug === t.dataset.rv);
      const st = rd ? rd.status : "";
      if (st === "new" || st === "queued") draftRemoveOne(t.dataset.rv, st);
      else draftRevertOne(t.dataset.rv);
      return;
    }
    if (t.dataset.chip) {
      const d = asArr(data.drafts).find((x) => x.slug === slug);
      draftChipClick(slug, d ? d.status : "error");
      return;
    }
    if (t.dataset.n) { call("editor.navigate", t.dataset.n); return; }
    if (t.dataset.e) {
      draftState.expanded[t.dataset.e] = !draftState.expanded[t.dataset.e];
      if (draftState.expanded[t.dataset.e]) { draftState.manualExpand[t.dataset.e] = true; delete draftState.manualCollapse[t.dataset.e]; }
      else { draftState.manualCollapse[t.dataset.e] = true; delete draftState.manualExpand[t.dataset.e]; }
      renderDraft();
      return;
    }
    // Row click toggles the diff — but never when the click started on a
    // control: the row's default activation (checkbox toggle) fires its
    // change event AFTER this handler, and a re-render here would detach
    // the input before that change reaches us.
    if (ev.target.closest("input,button,label,a,select,textarea")) return;
    draftState.expanded[slug] = !draftState.expanded[slug];
    if (draftState.expanded[slug]) { draftState.manualExpand[slug] = true; delete draftState.manualCollapse[slug]; }
    else { draftState.manualCollapse[slug] = true; delete draftState.manualExpand[slug]; }
    renderDraft();
  });
  // Persist user-resized diff heights (CSS resize handle) per session.
  let lastDiff = null;
  list.addEventListener("mousedown", (ev) => { lastDiff = ev.target.closest(".mk-diff2") || null; });
  document.addEventListener("mouseup", () => {
    if (lastDiff && lastDiff.dataset && lastDiff.dataset.d) {
      draftState.heights[lastDiff.dataset.d] = lastDiff.offsetHeight;
    }
    lastDiff = null;
  });
}

function renderAll() {
  el("mk-version").textContent = "v" + (data.version || "0.0.0");
  applyUpdateDot();
  renderDraft();
  renderVersions();
  renderLog();
  renderConflicts();
  renderSettings();
}

async function refreshData(spin) {
  if (spin) setSpin(true);
  try {
    const fresh = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel data"));
    if (fresh && typeof fresh === "object") data = fresh;
    bridgeFails = 0;
    clearErr();
  } catch (e) {
    // One miss is not an outage (boot races, tab wake-ups); the dot needs two.
    // A failed data command is a Lua-side problem, not a bridge timeout: hard failure.
    bridgeFails++;
    if (bridgeFails >= 2) {
      showErr(e && e.message ? e.message : String(e), "crit");
      notify("crit", "Mikiedi bridge hard failure: " + (e && e.message ? e.message : e), { id: "bridge-crit" });
    }
  }
  renderAll();
  if (spin) setSpin(false);
}

// --- poll: bridge reachability + sync activity ---
let lastRefreshAt = null;
let bridgeFails = 0;
async function poll() {
  try {
    const st = fixArr(await call("editor.invokeCommand", "Mikiedi: Panel poll"));
    if (!st) throw new Error("no status");
    bridgeFails = 0;
    clearErr();
    if (st.pendingRefresh === true) {
      setSpin(true);
    } else if (st.bridgeOk === true) {
      const at = st.lastRefreshAt || null;
      if (lastRefreshAt && at && at !== lastRefreshAt) flashSpin(1600);
      else if (!el("mk-refresh").classList.contains("busy")) setSpin(false);
      lastRefreshAt = at;
    } else {]=]
```

```space-lua
-- Part 2 of the panel client JS. Built as a table.concat of quoted lines
-- instead of one long [=[ string: SB's Lua parser only tolerates ~40KB of
-- [=[ content across a load, and part 1 + this block would cross it. Real
-- Lua has no such limit; this is purely a workaround for the SB parser.
mikiedi_panel_script_b = table.concat({
"",
"      const kind = st.errKind === \"crit\" ? \"crit\" : \"warn\";",
"      const msg = \"bridge reports itself unreachable\" + (st.errDetail ? \" (\" + st.errDetail + \")\" : \"\");",
"      showErr(msg, kind);",
"      if (kind === \"crit\") notify(\"crit\", \"Mikiedi bridge hard failure: \" + msg, { id: \"bridge-crit\" });",
"    }",
"    if (st.demoRefreshFail) {",
"      const kind = st.errKind === \"crit\" ? \"crit\" : \"warn\";",
"      const msg = st.errDetail || \"demo: simulated retrieval refresh failure\";",
"      showErr(msg, kind);",
"      notify(kind, (kind === \"crit\" ? \"Retrieval refresh FAILED: \" : \"Retrieval refresh failed (temporary, retrying): \") + msg, { id: \"demo-refresh-\" + kind });",
"    }",
"    // Conflicts badge can change in the background",
"    setConflictBadge(asArr(st.conflicts).length);",
"  } catch (e) {",
"    // One miss is not an outage (boot races, tab wake-ups); the dot needs two.",
"    bridgeFails++;",
"    setSpin(false);",
"    if (bridgeFails >= 2) {",
"      // A thrown poll command is a Lua-side problem, not a bridge timeout: hard failure.",
"      showErr(e && e.message ? e.message : String(e), \"crit\");",
"      notify(\"crit\", \"Mikiedi bridge hard failure: \" + (e && e.message ? e.message : e), { id: \"bridge-crit\" });",
"    }",
"  }",
"}",
"",
"// --- header interactions ---",
"el(\"mk-ver\").addEventListener(\"click\", () => show(\"changelog\"));",
"document.querySelector('[data-act=\"close\"]').addEventListener(\"click\", () => closeSelf());",
"",
"const dockMenu = el(\"mk-dockmenu\");",
"function renderDockMenu() {",
"  // Bottom/modal docks are GONE as of v0.5.5: SB's modal displacement",
"  // machinery deadlocks across dock switches and reloads (softlocks), and",
"  // the panel's Lua-side hide/show for those slots no-ops. Left/right only.",
"  const items = [",
"    [\"lhs\", \"Left sidebar\", ICONS.left],",
"    [\"rhs\", \"Right sidebar\", ICONS.right],",
"  ];",
"  // The iframe's own data-slot is the DOM truth for the current placement;",
"  // data.settings.dock is a cached snapshot that can trail a dock switch.",
"  const cur = (window.frameElement && window.frameElement.dataset.slot) || (data.settings && data.settings.dock) || \"rhs\";",
"  const curLabel = (items.find((it) => it[0] === cur) || items[1])[1];",
"  const dockBtn = el(\"mk-dock\");",
"  dockBtn.title = \"Shown as: \" + curLabel + \". Change placement\";",
"  dockBtn.innerHTML = ICONS[cur] || ICONS.dock;",
"  dockMenu.innerHTML = items.map(([slot, label, svg]) =>",
"    \"<button data-slot='\" + slot + \"'\" + (slot === cur ? \" class='active'\" : \"\") + \">\" + svg + label + \"</button>\").join(\"\");",
"    dockMenu.querySelectorAll(\"button\").forEach((b) => b.addEventListener(\"click\", async () => {",
"    dockMenu.hidden = true;",
"    const curSlot = window.frameElement ? window.frameElement.dataset.slot : null;",
"    const newSlot = b.dataset.slot;",
"    // Switch FIRST, persist AFTER: config.persist reloads the Lua env, and",
"    // a Dock command racing that reload loses its hide step (duplicates).",
"    await call(\"editor.invokeCommand\", \"Mikiedi: Dock panel\", curSlot ? [curSlot, newSlot] : [newSlot]);",
"    try {",
"      await call(\"config.persist\", \"mikiedi.dock\", newSlot);",
"    } catch (e) {}",
"  }));",
"}",
"el(\"mk-dock\").addEventListener(\"click\", (ev) => {",
"  ev.stopPropagation();",
"  renderDockMenu();",
"  dockMenu.hidden = !dockMenu.hidden;",
"});",
"document.addEventListener(\"click\", (ev) => {",
"  if (!dockMenu.hidden && !dockMenu.contains(ev.target) && ev.target !== el(\"mk-dock\")) dockMenu.hidden = true;",
"});",
"",
"// --- toolbar actions ---",
"document.querySelectorAll(\".mk-tabbar-right button\").forEach((b) => {",
"  b.addEventListener(\"click\", () => {",
"    const act = b.dataset.act;",
"    if (act === \"settings\") show(screen === \"settings\" ? \"logs\" : \"settings\");",
"    else if (act === \"help\") show(screen === \"help\" ? \"logs\" : \"help\");",
"    else if (act === \"issues\") call(\"editor.openUrl\", (data.repo || \"\") + \"/issues\");",
"    else if (act === \"repo\") call(\"editor.openUrl\", data.repo || \"\");",
"  });",
"});",
"el(\"mk-gear\").addEventListener(\"click\", () => show(screen === \"settings\" ? \"logs\" : \"settings\"));",
"el(\"mk-refresh\").addEventListener(\"click\", async () => {",
"  flashSpin(0);",
"  el(\"mk-refresh\").classList.add(\"busy\");",
"  await refreshData(true);",
"  el(\"mk-refresh\").classList.remove(\"busy\");",
"  if (screen === \"changelog\") await loadUpdates(true);",
"});",
"document.querySelectorAll(\".mk-tab\").forEach((t) => t.addEventListener(\"click\", () => show(t.dataset.tab)));",
"",
"// The native ≤600px float-over CSS only targets navigator panes",
"// (.sb-nav-root-*); plug panels like ours get nothing. Mirror the exact",
"// native rules for our .sb-panel containers in the parent document.",
"function ensureMobileFloat() {",
"  if (!window.frameElement) return;",
"  const slot = window.frameElement.dataset.slot;",
"  if (slot !== \"lhs\" && slot !== \"rhs\") return;",
"  const css = `@media (max-width: 600px) {",
"    #sb-main { position: relative; }",
"    .sb-panel:has(> iframe[data-slot=\"${slot}\"]) { position: absolute !important; top: 0; bottom: 0; border: 0; flex: none !important; z-index: 15; box-shadow: 0 0 18px rgba(0,0,0,.18); }",
"    .sb-panel:has(> iframe[data-slot=\"${slot}\"]:not([hidden])) { width: calc(100% - 44px); }",
"    .sb-panel:has(> iframe[data-slot=\"${slot}\"]) { ${slot === \"lhs\" ? \"left: 0;\" : \"right: 0;\"} }",
"  }`;",
"  let st = parent.document.getElementById(\"mk-mobile-float\");",
"  if (!st) {",
"    st = parent.document.createElement(\"style\");",
"    st.id = \"mk-mobile-float\";",
"    parent.document.head.appendChild(st);",
"  }",
"  st.textContent = css;",
"}",
"",
"// Adjustable width like native sidebars (desktop only): a 6px drag strip on",
"// the panel's inner edge, styled after the native .sb-resizer. Dragging sets",
"// the container's flex-basis live; releasing persists it in config so future",
"// show_panel re-renders (\"Mikiedi.dock_width\") keep the width.",
"function ensureResizer() {",
"  if (!window.frameElement) return;",
"  const fe = window.frameElement;",
"  const slot = fe.dataset.slot;",
"  const c = fe.closest(\".sb-panel\");",
"  if (!c || (slot !== \"lhs\" && slot !== \"rhs\")) return;",
"  if (parent.matchMedia(\"(max-width: 600px)\").matches) return;",
"  let rz = c.querySelector(\".mk-resizer\");",
"  if (!rz) {",
"    rz = parent.document.createElement(\"div\");",
"    rz.className = \"mk-resizer mk-resizer-\" + slot;",
"    rz.title = \"Drag to resize the sidebar\";",
"    rz.addEventListener(\"pointerdown\", (ev) => {",
"      ev.preventDefault();",
"      // screenX, not clientX: once the drag crosses into the panel iframe,",
"      // move events are delivered with clientX relative to the IFRAME's own",
"      // viewport, so a clientX anchor captured in the parent produces garbage",
"      // deltas (width snapped to a clamp and the drag appeared dead — paid",
"      // 12/03). screenX is the same OS-space value in both documents.",
"      const startX = ev.screenX;",
"      const startW = c.getBoundingClientRect().width;",
"      const dir = slot === \"lhs\" ? 1 : -1;",
"      let done = false;",
"      const move = (e2) => {",
"        if (done) return;",
"        const w = Math.round(Math.min(640, Math.max(200, startW + dir * (e2.screenX - startX))));",
"        c.style.flex = \"0 0 \" + w + \"px\";",
"      };",
"      const up = (e2) => {",
"        if (done) return;",
"        done = true;",
"        rz.classList.remove(\"dragging\");",
"        for (const t of [parent, document]) {",
"          t.removeEventListener(\"pointermove\", move);",
"          t.removeEventListener(\"pointerup\", up);",
"          t.removeEventListener(\"pointercancel\", up);",
"        }",
"        const w = Math.round(c.getBoundingClientRect().width);",
"        if (w >= 200 && w <= 640) {",
"          call(\"config.persist\", \"mikiedi.dock_width\", w).catch(() => {});",
"        }",
"      };",
"      // Listen in BOTH contexts: over the editor the pointer events go to the",
"      // parent document, over the panel to this iframe. No pointer capture —",
"      // setPointerCapture on a parent element threw NotFoundError in practice.",
"      for (const t of [parent, document]) {",
"        t.addEventListener(\"pointermove\", move);",
"        t.addEventListener(\"pointerup\", up);",
"        t.addEventListener(\"pointercancel\", up);",
"      }",
"      rz.classList.add(\"dragging\");",
"    });",
"    c.appendChild(rz);",
"  }",
"}",
"",
"// Resizer styling lives in the parent document (the strip is a parent node).",
"function ensureParentCss() {",
"  const css = `.sb-panel:has(>.mk-resizer){position:relative}",
".mk-resizer{position:absolute;top:0;bottom:0;width:6px;cursor:col-resize;z-index:5;touch-action:none}",
".mk-resizer::after{content:\"\";position:absolute;top:0;bottom:0;width:2px;background-color:rgba(0,0,0,0);transition:background-color 120ms ease-out}",
".mk-resizer-lhs{right:0}.mk-resizer-lhs::after{right:0}",
".mk-resizer-rhs{left:0}.mk-resizer-rhs::after{left:0}",
".mk-resizer:hover::after,.mk-resizer.dragging::after{background-color:var(--ui-surface-border-color)}`;",
"  let st = parent.document.getElementById(\"mk-parent-css\");",
"  if (!st) {",
"    st = parent.document.createElement(\"style\");",
"    st.id = \"mk-parent-css\";",
"    parent.document.head.appendChild(st);",
"  }",
"  st.textContent = css;",
"}",
"",
"// Native mobile \"super sidebar\" button: a 44px toggle in the top bar that",
"// shows/hides the last-used lhs/rhs sidebar. We reuse the native class names",
"// (.sb-mobile-dock-button) so the platform's own CSS styles and media-query",
"// visibility apply to our button for free. Clicking toggles the panel; the",
"// button persists in the top bar after the panel closes, like the native one.",
"// The button is owned by the parent-context sync script below, so its click",
"// handler never depends on this iframe staying alive.",
"//",
"// The same script also owns DOCK ARBITRATION for lhs/rhs (native sidebars",
"// stack by z-order: the pane opened last covers the one below, and closing",
"// it reveals the one underneath). Rules, per slot:",
"//   - a panel iframe renders while a native pane is present -> Mikiedi on",
"//     top (native pane hidden but kept, restored when Mikiedi closes)",
"//   - a native pane appears while the panel is visible -> native on top",
"//     (our container hidden, restored when the pane closes)",
"// It also reports the stacked state to Lua (\"Mikiedi: Panel stacked\" /",
"// \"unstacked\") so the top-bar toggle can bring Mikiedi back on top instead",
"// of closing it while covered.",
"// Native mobile \"super sidebar\" button: a 44px toggle in the top bar that",
"// shows/hides the top pane of one side. We reuse the native class names",
"// (.sb-mobile-dock-button + -left/-right) so the platform's own CSS styles,",
"// media-query visibility and side placement apply to our button for free;",
"// like the native buttons, position comes from DOM order (left button is",
"// the first child of #sb-top, right button the last). Clicking toggles the",
"// panel; the button persists after the panel closes, and STANDS DOWN",
"// per-side whenever a native sidebar button owns that side — that is the",
"// native \"last used sidebar\" semantics: the visible button always",
"// controls whatever is currently on top of that side.",
"// The button is owned by the parent-context sync script below, so its click",
"// handler never depends on this iframe staying alive.",
"//",
"// The same script also owns DOCK ARBITRATION for lhs/rhs (native sidebars",
"// stack by z-order: the pane opened last covers the one below, and closing",
"// it reveals the one underneath). Rules, per slot:",
"//   - a panel iframe renders while a native pane is present -> Mikiedi on",
"//     top (native pane hidden but kept, restored when Mikiedi closes)",
"//   - a native pane appears while the panel is visible -> native on top",
"//     (our container hidden, restored when the pane closes)",
"//   - a native pane re-showing itself while Mikiedi is on top -> native",
"//     takes the top (last-opened-wins)",
"// It reports state transitions to Lua: covered/uncovered (a native pane",
"// EXISTS in the slot) and stacked/unstacked (the native pane is ON TOP).",
"// Lua uses \"covered\" to never call editor.hidePanel while a native pane",
"// shares the slot — on SB 3.0 hidePanel destroys BOTH panes in the slot.",
"function ensureMobileDockSync(meSlot) {",
"  if (!window.frameElement) return;",
"  // The script element persists after the iframe dies, so an existence guard",
"  // would keep serving a STALE version forever. Remove and re-inject fresh.",
"  const old = parent.document.getElementById(\"mk-dock-sync\");",
"  if (old) old.remove();",
"  const s = parent.document.createElement(\"script\");",
"  s.id = \"mk-dock-sync\";",
"  s.textContent = \"(function(){\" +",
"    \"var ME=\" + JSON.stringify(meSlot || null) + \";\" +",
"    // Each re-render bumps the generation; observers from older generations",
"    // go dormant so two arbitrations never fight over the same slot.",
"    \"var G=(window.__mkArbGen=(window.__mkArbGen||0)+1);\" +",
"    \"var mq=window.matchMedia('(max-width: 600px)');\" +",
"    \"var SLOTS=['lhs','rhs'];\" +",
"    \"function panelFe(){var all=document.querySelectorAll('.sb-panel iframe[data-slot=\\\"lhs\\\"],.sb-panel iframe[data-slot=\\\"rhs\\\"]');for(var i=0;i<all.length;i++){var c=all[i].closest('.sb-panel');if(c&&!c.dataset.mkClosed&&c.style.display!=='none')return all[i];}return all[0]||null;}\" +",
"    \"function feOpen(){var f=panelFe();if(!f)return false;var c=f.closest('.sb-panel');return !c||!c.dataset.mkClosed;}\" +",
"    \"function navEl(sl){return document.querySelector('.sb-nav-root-'+sl);}\" +",
"    \"function navEls(sl){return Array.prototype.slice.call(document.querySelectorAll('.sb-nav-root-'+sl));}\" +",
"    \"function panelEl(sl){var all=document.querySelectorAll('.sb-panel');for(var i=all.length-1;i>=0;i--){if(all[i].querySelector('iframe[data-slot=\\\"'+sl+'\\\"]'))return all[i];}return null;}\" +",
"    \"function vis(el){return !!el&&el.style.display!=='none'&&!el.hidden;}\" +",
"    \"function setDisp(el,on){if(el){var w=on?'':'none';if(el.style.display!==w)el.style.display=w;}}\" +",
"    // top: which pane is on top per slot ('mk' | 'nav' | null).",
"    \"var top=window.__mkTop=window.__mkTop||{lhs:null,rhs:null};\" +",
"    \"var covered={lhs:false,rhs:false};\" +",
"    \"var stk={lhs:false,rhs:false};\" +",
"    \"var lastUsed=window.__mkLastUsed=window.__mkLastUsed||{lhs:null,rhs:null},wasOpen={lhs:false,rhs:false},mkNavClick=window.__mkNavClick=window.__mkNavClick||{lhs:null,rhs:null},mkNavEl=window.__mkNavEl=window.__mkNavEl||{lhs:null,rhs:null};\" +",
"    \"function luaCmd(n,a){try{syscall('editor.invokeCommand',n,a);}catch(e){}}\" +",
"    \"function reconcile(sl){\" +",
"      // N-pane safe: SB keeps ONE .sb-nav-root per side today, but the",
"      // model must not assume it — treat every pane in the slot as a stack.",
"      \"var navs=navEls(sl),pan=panelEl(sl);\" +",
"      \"var anyVis=navs.some(vis);\" +",
"      \"var both=!!(navs.length&&pan&&!pan.dataset.mkClosed);\" +",
"      \"if(both){\" +",
"          // Mobile (<=600px): sidebars are EXCLUSIVE - a native pane's",
"          // appearance CLOSES the panel (native semantics). Tucking it",
"          // underneath (desktop stack) made every pane close re-reveal",
"          // Mikiedi - read as 'Mikiedi always re-opens' (paid 12/03).",
"          \"if(mq.matches&&anyVis){top[sl]='nav';lastUsed[sl]='nav';setDisp(pan,false);pan.dataset.mkClosed='1';navs.forEach(function(n){setDisp(n,true);delete n.dataset.mkHidden;});}\" +",
          "\"else if(top[sl]==='mk'){\" +",
"          // A pane is visible but NOT hidden by us: it re-showed itself, so",
"          // the native panes take the top (last-opened-wins). All panes in",
"          // the slot are shown — they are one native stack.",
"          \"if(anyVis){top[sl]='nav';lastUsed[sl]='nav';setDisp(pan,false);pan.dataset.mkStacked='1';navs.forEach(function(n){setDisp(n,true);delete n.dataset.mkHidden;});}\" +",
"          \"else{navs.forEach(function(n){var wasv=vis(n);setDisp(n,false);if(wasv)n.dataset.mkHidden='1';});setDisp(pan,true);delete pan.dataset.mkStacked;}\" +",
"        \"}else{\" +",
"          \"top[sl]='nav';lastUsed[sl]='nav';setDisp(pan,false);pan.dataset.mkStacked='1';navs.forEach(function(n){setDisp(n,true);delete n.dataset.mkHidden;});\" +",
"        \"}\" +",
"        \"if(!covered[sl]){covered[sl]=true;luaCmd('Mikiedi: Panel covered',[sl]);}\" +",
"        \"var nowStk=(top[sl]==='nav');\" +",
"        \"if(stk[sl]!==nowStk){stk[sl]=nowStk;luaCmd(nowStk?'Mikiedi: Panel stacked':'Mikiedi: Panel unstacked');}\" +",
"      \"}else{\" +",
"        \"if(covered[sl]){covered[sl]=false;luaCmd('Mikiedi: Panel uncovered',[sl]);}\" +",
"        \"if(stk[sl]){stk[sl]=false;luaCmd('Mikiedi: Panel unstacked');}\" +",
"        \"if(pan){if(pan.dataset.mkClosed){setDisp(pan,false);}else{setDisp(pan,true);delete pan.dataset.mkStacked;}}\" +",
"        // Mobile: panes WE hid during the claim stay hidden when the panel",
"        // closes (native exclusivity - closing reveals nothing).",
"        \"navs.forEach(function(n){if(mq.matches&&n.dataset.mkHidden){return;}setDisp(n,true);delete n.dataset.mkHidden;});\" +",
"        \"if(pan&&pan.dataset.mkHidePanel){delete pan.dataset.mkHidePanel;try{syscall('editor.hidePanel',sl);}catch(e){}}\" +",
"        \"top[sl]=null;\" +",
"      \"}\" +",
"    \"}\" +",
"    \"function reconcileAll(){SLOTS.forEach(reconcile);fixTopBar();}\" +",
"    // Top-bar reconcile: #sb-top mirrors the layout columns with pane",
"    // spacers flanking the main child (lhs spacer before, rhs after) plus a",
"    // 'panel' child reserving a visible plug panel's width. Two stale-state",
"    // shapes misallocate it (reported 12/03 as the top bar shifting left,",
"    // then the opposite direction): (1) when the arbiter claims a pane's",
"    // slot, SB keeps the pane's spacer and never adds the panel's reserve;",
"    // (2) SB keeps the 'panel' reserve while the panel is only HIDDEN by us",
"    // (mkClosed, non-destructive close) and even pairs it with a pane",
"    // spacer on the other side after pane/panel dances. fixTopBar is fully",
"    // state-derived: hide every spacer whose side has no visible pane,",
"    // hide SB's panel reserve when no panel is actually open, and reserve",
"    // the visible panel's width ourselves when SB hasn't.",
"    \"function fixTopBar(){\" +",
"      \"var t=document.getElementById('sb-top');if(!t||window.__mkArbGen!==G)return;\" +",
"      \"var kids=[].slice.call(t.children),mi=-1,i;\" +",
"      \"for(i=0;i<kids.length;i++){if(kids[i].classList&&kids[i].classList.contains('main')){mi=i;break;}}\" +",
"      \"if(mi<0)return;\" +",
"      \"function paneVisible(sl){var ns=navEls(sl),i2;for(i2=0;i2<ns.length;i2++){if(ns[i2].style.display!=='none')return true;}return false;}\" +",
"      \"function setSp(list,show){var k,e;for(k=0;k<list.length;k++){e=list[k];if(!show){if(e.style.display!=='none'){e.dataset.mkSpHidden='1';e.style.display='none';}}else if(e.dataset.mkSpHidden){e.style.display='';delete e.dataset.mkSpHidden;}}}\" +",
"      \"var pre=[],post=[];\" +",
"      \"for(i=0;i<kids.length;i++){var e5=kids[i];if(!e5.classList||e5.classList.contains('mk-top-spacer'))continue;if(e5.classList.contains('sb-nav-spacer')){(i<mi?pre:post).push(e5);}}\" +",
"      \"setSp(pre,paneVisible('lhs'));setSp(post,paneVisible('rhs'));\" +",
"      \"var pv=null,pvAny=false,all=document.querySelectorAll('.sb-panel'),i4;\" +",
"      \"for(i4=all.length-1;i4>=0;i4--){var fe4=all[i4].querySelector('iframe[data-slot]');if(!fe4)continue;var sl4=fe4.dataset.slot;if(sl4!=='lhs'&&sl4!=='rhs')continue;if(!all[i4].dataset.mkClosed&&all[i4].style.display!=='none'){pvAny=true;if(sl4===ME)pv=all[i4];}}\" +",
"      \"var own=null,sbp=null,k3;\" +",
"      \"for(k3=0;k3<kids.length;k3++){if(kids[k3].classList){if(kids[k3].classList.contains('mk-top-spacer'))own=kids[k3];if(kids[k3].classList.contains('panel')&&!sbp)sbp=kids[k3];}}\" +",
"      \"var mob=mq.matches;\" +",
"      // Mobile (<=600px): panels and panes FLOAT over the content, so the",
"      // top bar must reserve nothing. SB still adds its own 'panel' child",
"      // (the panel's width) when a plug panel is open, which squeezed main",
"      // to 0 on a phone viewport and pushed the super button off-screen",
"      // (paid 12/03: his 'bar shifts left when open' + 'super button hidden",
"      // while open'). Reserve width only on desktop.",
"      \"if(mob){\" +",
"        \"if(own&&own.style.display!=='none')own.style.display='none';\" +",
"        \"if(sbp&&sbp.style.display!=='none'){sbp.dataset.mkPnlHidden='1';sbp.style.display='none';}\" +",
"      \"}else{\" +",
"      \"if(pv&&!sbp){var w=Math.round(pv.getBoundingClientRect().width);if(!own){own=document.createElement('div');own.className='mk-top-spacer';}\" +",
"        \"own.style.flex='0 0 '+w+'px';own.style.display='';\" +",
"        \"var me2=kids[mi],ok; if(ME==='lhs'){ok=own.nextElementSibling===me2;}else{ok=me2.nextElementSibling===own;} if(!ok){if(ME==='lhs'){t.insertBefore(own,me2);}else{t.insertBefore(own,me2.nextSibling);}}\" +",
"      \"}else if(own&&own.style.display!=='none'){own.style.display='none';}\" +",
"      \"if(!pvAny&&sbp&&sbp.style.display!=='none'){sbp.dataset.mkPnlHidden='1';sbp.style.display='none';}\" +",
"      \"else if(sbp&&sbp.dataset.mkPnlHidden&&pvAny&&sbp.style.display==='none'){sbp.style.display='';delete sbp.dataset.mkPnlHidden;}\" +",
"      \"}\" +",
"    \"}\" +",
"    // A panel present at script start means it was JUST rendered (deliberate",
"    // open, dock move, or re-show over a covered native pane): the panel",
"    // wins its slot. Clear any closed markers the reused container carries.",
"    \"SLOTS.forEach(function(sl){var p=panelEl(sl);if(p&&sl===ME){top[sl]='mk';lastUsed[sl]='mk';delete p.dataset.mkStacked;delete p.dataset.mkClosed;setDisp(p,true);navEls(sl).forEach(function(n){var wasv=vis(n);setDisp(n,false);if(wasv)n.dataset.mkHidden='1';});}});\" +",
"    \"var mo=new MutationObserver(function(muts){\" +",
"      \"if(window.__mkArbGen!==G)return;\" +",

"      \"for(var i=0;i<muts.length;i++){var m=muts[i];var t2=m.target;\" +",
"        \"if(t2&&t2.nodeType===1&&t2.matches&&t2.matches('.sb-nav-root-lhs,.sb-nav-root-rhs')){\" +",
"          \"var sl2=t2.classList.contains('sb-nav-root-lhs')?'lhs':'rhs';\" +",
"          \"if(t2.dataset.mkHidden==='1'&&((m.attributeName==='class')||(m.attributeName==='style'&&t2.style.display!=='none')||(m.attributeName==='hidden'&&!t2.hidden))){top[sl2]='nav';lastUsed[sl2]='nav';}\" +",
"          \"else if(top[sl2]==='nav'&&!t2.dataset.mkHidden&&m.attributeName==='style'&&t2.style.display==='none'){\" +",
"            \"var allP=navEls(sl2),anyOpen=false;\" +",
"            \"for(var q=0;q<allP.length;q++){if(allP[q].style.display!=='none'){anyOpen=true;break;}}\" +",
"            \"if(!anyOpen){top[sl2]='mk';if(!mq.matches)lastUsed[sl2]='mk';}\" +",
"          \"}\" +",
"        \"}\" +",
"        \"for(var j=0;j<m.addedNodes.length;j++){var n=m.addedNodes[j];if(n.nodeType!==1||!n.matches)continue;\" +",
"          \"if(n.matches('.sb-nav-root-lhs,.sb-nav-root-rhs')&&n.style.display!=='none'&&getComputedStyle(n).display!=='none'){var sl=n.classList.contains('sb-nav-root-lhs')?'lhs':'rhs';top[sl]='nav';lastUsed[sl]='nav';}\" +",
"          \"else if(n.matches('.sb-panel')){var fe=n.querySelector('iframe[data-slot=\\\"lhs\\\"],iframe[data-slot=\\\"rhs\\\"]');if(fe){top[fe.dataset.slot]='mk';lastUsed[fe.dataset.slot]='mk';}}\" +",
"          \"else if(n.matches('iframe[data-slot=\\\"lhs\\\"],iframe[data-slot=\\\"rhs\\\"]')){top[n.dataset.slot]='mk';lastUsed[n.dataset.slot]='mk';}\" +",
"        \"}\" +",
"      \"}\" +",
"      \"reconcileAll();ensure();\" +",
"    \"});\" +",
"    // Attribute mutations matter as much as node adds: SB re-shows a navigator",
"    // pane by CLASS-TOGGLING the persistent .sb-nav-root-* element (no node",
"    // add at all). Our own writes settle idempotently: when we hide a pane we",
"    // always leave style.display='none' + mkHidden, so a class flip on a",
"    // marked pane (or a visible-but-marked pane) is the CLIENT re-showing it",
"    // and the slot goes back to the native pane. Mirror case: while the",
"    // native pane is on top our writes set style.display='', so an external",
"    // write of 'none' means the client closed the pane and the panel",
"    // underneath is revealed.",
"    \"mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['style','hidden','class']});\" +",
"    \"function place(b,slot){var t=document.getElementById('sb-top');if(!t)return;\" +",
"      \"if(slot==='lhs'){if(b.parentElement!==t||b.previousElementSibling!==null){t.insertBefore(b,t.firstChild);}}\" +",
"      \"else{if(b.parentElement!==t||b.nextElementSibling!==null){t.appendChild(b);}}}\" +",
"    \"function announce(slot){\" +",
"    \"  var open2=feOpen();\" +",
"    \"  if(open2){luaCmd('Mikiedi: Panel open',[slot]);luaCmd('Mikiedi: Panel '+(covered[slot]?'covered':'uncovered'),[slot]);luaCmd('Mikiedi: Panel '+(stk[slot]?'stacked':'unstacked'));}\" +",
"    \"  else{luaCmd('Mikiedi: Panel closed');}\" +",
"    \"}\" +",
"    \"function dedupe(dock){\" +",
"    \"  var seen=[],all=document.querySelectorAll('.sb-panel');\" +",
"    \"  for(var i=0;i<all.length;i++){var fe2=all[i].querySelector('iframe[data-slot=\\\"lhs\\\"],iframe[data-slot=\\\"rhs\\\"]');if(!fe2||all[i].dataset.mkClosed)continue;seen.push({c:all[i],s:fe2.dataset.slot});}\" +",
"    \"  if(seen.length<2)return;\" +",
"    \"  var keep=null;for(var j=0;j<seen.length;j++){if(keep===null||seen[j].s===dock)keep=seen[j];}\" +",
"    \"  for(var k=0;k<seen.length;k++){if(seen[k]!==keep){seen[k].c.style.display='none';seen[k].c.dataset.mkClosed='1';}}\" +",
"    \"  var staleBM=document.querySelectorAll('.sb-panel iframe[data-slot=\\\"bhs\\\"],.sb-panel iframe[data-slot=\\\"modal\\\"]');\" +",
"    \"  for(var m=0;m<staleBM.length;m++){var cc=staleBM[m].closest('.sb-panel');if(cc&&!cc.dataset.mkClosed){try{syscall('editor.hidePanel',staleBM[m].dataset.slot);}catch(e){}}}\" +",
"    \"}\" +",
"    \"function ensure(){\" +",
"      \"if(window.__mkArbGen!==G)return;\" +",
"      \"var b=document.getElementById('mk-mobile-dock');\" +",
"      \"var fe=panelFe();\" +",
"      \"var slot=(feOpen()&&fe&&fe.dataset.slot)||((lastUsed.lhs&&!lastUsed.rhs)?'lhs':((lastUsed.rhs&&!lastUsed.lhs)?'rhs':((b&&b.dataset.mkSlot)||'rhs')));\" +",
"      \"var want=mq.matches&&(feOpen()||b||ensure._ever);\" +",
"      \"if(want&&!b){\" +",
"        \"b=document.createElement('button');b.type='button';b.id='mk-mobile-dock';\" +",
"        \"b.dataset.mkSlot=slot;\" +",
"        \"b.className='sb-mobile-dock-button sb-mobile-dock-'+(slot==='lhs'?'left':'right');\" +",
"        \"b.innerHTML='<svg viewBox=\\\"0 0 24 24\\\" width=\\\"20\\\" height=\\\"20\\\" fill=\\\"none\\\" stroke=\\\"currentColor\\\" stroke-width=\\\"2\\\" stroke-linecap=\\\"round\\\" stroke-linejoin=\\\"round\\\"><rect x=\\\"3\\\" y=\\\"3\\\" width=\\\"18\\\" height=\\\"18\\\" rx=\\\"2\\\"/><path d=\\\"M9 3v18\\\"/></svg>';\" +",
"        \"b.addEventListener('click',function(){var s=b.classList.contains('sb-mobile-dock-left')?'lhs':'rhs';if(feOpen()){try{syscall('editor.invokeCommand','Mikiedi: Show panel',[s,'close']);}catch(e){}return;}if(lastUsed[s]==='nav'){var ne=mkNavEl[s];if(ne){try{ne.click();}catch(e){}return;}if(mkNavClick[s]){try{mkNavClick[s]();}catch(e){}return;}}try{syscall('editor.invokeCommand','Mikiedi: Show panel',[s,'open']);}catch(e){}});\" +",
"        \"var topEl=document.getElementById('sb-top');if(!topEl){b=null;return;}\" +",
"      \"}\" +",
"      \"if(b){\" +",
"        \"ensure._ever=true;\" +",
"        \"if(b.dataset.mkSlot!==slot){b.dataset.mkSlot=slot;b.className='sb-mobile-dock-button sb-mobile-dock-'+(slot==='lhs'?'left':'right');}\" +",
"        \"place(b,slot);\" +",
"        \"var sideCls=slot==='lhs'?'left':'right';\" +",
"        \"var nat=document.querySelector('.sb-mobile-dock-button:not(#mk-mobile-dock).sb-mobile-dock-'+sideCls);\" +",
"        \"['lhs','rhs'].forEach(function(ps){var nx=document.querySelector('.sb-mobile-dock-button:not(#mk-mobile-dock).sb-mobile-dock-'+(ps==='lhs'?'left':'right'));if(nx){mkNavEl[ps]=nx;try{mkNavClick[ps]=nx.l['clickfalse'];}catch(e){}}});\" +",
"        \"var open=feOpen();\" +",
"        \"var stacked=(top[slot]==='nav');\" +",
"        // The visible button always controls the top pane of this side:",
"        // panel open on top -> ours; native pane on top -> native's; panel",
"        // closed -> the last-used side's button: a native pane used last means",
"        // the native button (it reopens the pane); Mikiedi last means ours.",
"        \"if(open&&!stacked){b.style.display='';if(nat)nat.style.display='none';lastUsed[slot]='mk';}\" +",
"        \"else if(open&&stacked){if(nat){nat.style.display='';b.style.display='none';}else{b.style.display='';}}\" +",
"        \"else{var nv=false,ns2=navEls(slot);for(var q2=0;q2<ns2.length;q2++){if(vis(ns2[q2])){nv=true;break;}}\" +",
"          // Closed: hand over to the native button ONLY when a native pane",
"          // is actually visible on this side, or that side's last use was native",
"          // (lastUsed nav, its button reopens the pane). Otherwise OURS stays — SB's native button cannot reopen Mikiedi",
"          // (paid 12/03: after closing, the button went dead on mobile).",
"          \"if(nv&&nat){nat.style.display='';b.style.display='none';}\" +",
"          \"else if(nat&&lastUsed[slot]==='nav'){nat.style.display='';b.style.display='none';}\" +",
"          \"else{b.style.display='';if(nat)nat.style.display='none';}}\" +",
"        \"b.setAttribute('aria-expanded',open?'true':'false');\" +",
"        \"b.setAttribute('aria-label',(open?'Close':'Open')+' Mikiedi sidebar');\" +",
"      \"}\" +",
"      \"try{syscall('config.get','mikiedi.dock').then(function(d){dedupe(String(d||'rhs'));}).catch(function(){});}catch(e){}\" +",
"      \"fixTopBar();\" +",
"      \"var o2=feOpen();if(!o2&&wasOpen[slot]&&!navEls(slot).some(vis)){lastUsed[slot]='mk';}wasOpen[slot]=o2;\" +",
"      \"announce(slot);\" +",
"    \"}\" +",
"    \"if(mq.addEventListener)mq.addEventListener('change',function(){if(window.__mkArbGen!==G)return;ensure();});\" +",
"    \"setInterval(function(){if(window.__mkArbGen!==G)return;ensure();},2000);\" +",
"    \"reconcileAll();ensure();\" +",
"  \"})();\";",
"  parent.document.head.appendChild(s);",
"}",
"// On lhs/rhs a plug panel coexists with navigator panes. Native sidebars",
"// STACK by z-order: the pane opened last covers the one below, and closing",
"// it reveals the one underneath. That arbitration lives in the permanent",
"// parent-context script (see ensureMobileDockSync) so it survives the panel",
"// iframe closing — an iframe-local watcher can't restore a native pane that",
"// was hidden behind us after we die.",
"",
"// --- boot ---",
"// Non-destructive close: hide only OUR container and restore the native",
"// pane we hid. NEVER editor.hidePanel from here — on SB 3.0 it destroys",
"// BOTH panes sharing the slot, which killed user sidebars.",
"function closeSelf() {",
"  try {",
"    const fe = window.frameElement;",
"    const slot = fe ? fe.dataset.slot : null;",
"    if (fe) {",
"      const c = fe.closest('.sb-panel');",
"      if (c) { c.style.display = 'none'; c.dataset.mkClosed = '1'; }",
"      const navs = slot ? parent.document.querySelectorAll('.sb-nav-root-' + slot) : null;",
"      if (navs) navs.forEach(function(n){ if (n.dataset.mkHidden) { n.style.display = ''; delete n.dataset.mkHidden; } });",
"      // If no navigator pane shares this slot, ask the arbiter to fully",
"      // clear SB's panel state (editor.hidePanel). Leaving the config in",
"      // place keeps SB's top-bar panel reserve alive across reloads, which",
"      // shifted the bar on the FIRST pane open of a session (no arbiter is",
"      // alive before the first panel render to correct it).",
"      if (slot && !parent.document.querySelector('.sb-nav-root-' + slot)) {",
"        c.dataset.mkHidePanel = '1';",
"      }",
"    }",
"  } catch (e) {}",
"  call(\"editor.invokeCommand\", \"Mikiedi: Panel closed\");",
"}",
"if (el(\"mk-close-now\")) {",
"  // Closing render (covered-aware close from Lua): skip normal boot.",
"  closeSelf();",
"} else {",
"  // Defer the boot a beat: if SB restores a panel across a reload, its own",
"  // restore path can race our boot-time syscalls and wedge the client",
"  // (observed intermittently). Letting SB settle first avoids it.",
"  setTimeout(function() {",
"  ensureMobileFloat();",
"  ensureParentCss();",
"  ensureResizer();",
"  ensureMobileDockSync(window.frameElement ? window.frameElement.dataset.slot : null);",
"  renderAll();",
"  renderSettings();",
"  wireDraft();",
"  show(screen);",
"  // v0.6.2: live current-page tracking — poll the editor so the Draft tab's",
"  // highlight follows navigation without a payload refresh.",
"  syncCurrentPage();",
"  setInterval(syncCurrentPage, 1200);",
"  // Demo notices (a long lorem ipsum) exercise the banner stack and the",
"  // \"More\" popup. The fake update banner is NOT here anymore (v0.6.5): it",
"  // and the version dot both derive from the demo release now. Deliberately",
"  // NOT once-marked: every re-render re-queues them so they can be tested",
"  // repeatedly.",
"  if (data.demo_notices) {",
"    for (const n of asArr(data.demo_notices)) {",
"    notify(n.tone || \"info\", n.text || \"\", { id: n.id || \"demo\", html: n.html, action: n.action });",
"    }",
"  }",
"  loadUpdates(false).then(bootNotices);",
"  // The first syscall can race the panel's listener; give it a beat.",
"  setTimeout(poll, 2500);",
"  setInterval(poll, 30000);",
"  }, 300);",
"}",
}, "\n")
```


```space-style
/* Mikiedi top-bar button: letter M branding. actionButton icons are Lucide
   NAME strings only and no letter glyph exists, so hide the rendered icon and
   render a capital M in its place (target by title prefix). */
#sb-top button[title^="Mikiedi panel"] svg { display: none; }
#sb-top button[title^="Mikiedi panel"]::before {
  content: "M";
  font-weight: 700;
  font-size: 15px;
  line-height: 1;
  color: var(--subtle-color, currentColor);
}
```
