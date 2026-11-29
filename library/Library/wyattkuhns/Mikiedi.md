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
| `Mikiedi: Publish current page` | Validates and publishes this page into Cadet memory |
| `Mikiedi: Publish pages…` | Pick a page to publish |
| `Mikiedi: Refresh from Cadet` | Pull the canonical version of this page, with conflict safety |
| `Mikiedi: Delete page from Cadet` | CAS-guarded deletion of this page from Cadet memory, with confirmations |
| `Mikiedi: Resolve conflict` | Keep Cadet's version or publish this space's version for a recorded conflict |
| `Mikiedi: Show panel` | The v0.5 sidebar panel: Logs + Conflicts tabs, version history with diffs, undo/redo, Settings / Help / Changelog screens, dock switcher (left / right / bottom / floating), live sync indicator — also a top-bar button (book icon) |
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
          space.writePage(r.slug, pr.result.content)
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
  name = "Mikiedi: Publish current page",
  run = function()
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      if mikiedi.is_excluded(name) then
        editor.alert("Mikiedi: library/config pages (Library/*, CONFIG, Mikiedi/*) are never published.")
        return
      end
      local valid, why = mikiedi.check_slug(name)
      if not valid then
        editor.alert(why)
        return
      end
      local text = editor.getText()
      if text:match("^%-%-%-") == nil then
        if editor.confirm("This page has no frontmatter. Prepend a Mikiedi scaffold (title, slug, empty tags and links)?") then
          text = table.concat({ "---", "title: " .. name, "slug: " .. name, "tags:", "links:", "---", "", text }, "\n")
          space.writePage(name, text)
        end
      end
      -- Rename guard: a stale frontmatter slug after a rename would silently
      -- publish under a different identity than the page says it is.
      local fm = text:match("^%-%-%-\n(.-)\n%-%-%-")
      if fm then
        local declared = fm:match("^slug:%s*(%S+)")
        if declared and declared ~= name then
          if not editor.confirm("Frontmatter says slug: " .. declared .. ", but this page is '" .. name .. "'. Cadet identity comes from the page NAME ('" .. name .. "'). If you renamed this page, consider that cross-references in Cadet still point at the old slug.\n\nPublish anyway under '" .. name .. "'?") then
            return
          end
        end
      end
      mikiedi.publish_pages({ { slug = name, content = text } })
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Publish pages…",
  run = function()
    local ok, err = pcall(function()
      local options = {}
      for _, meta in ipairs(space.listPages()) do
        local name = meta.name or meta
        if not mikiedi.is_excluded(name) then
          local valid = mikiedi.check_slug(name)
          if valid then
            table.insert(options, { name = name, value = name })
          end
        end
      end
      if #options == 0 then
        editor.alert("Mikiedi: no publishable pages found (all pages are library/config pages or have invalid slugs).")
        return
      end
      local picked = editor.filterBox("Publish page:", options, "Only pages with valid Cadet slugs are listed")
      if picked == nil then return end
      local text = space.readPage(picked.value)
      mikiedi.publish_pages({ { slug = picked.value, content = text } })
    end)
    if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
  end,
}

command.define {
  name = "Mikiedi: Refresh from Cadet",
  run = function()
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      if mikiedi.is_excluded(name) then
        editor.alert("Mikiedi: library/config pages are not part of the bridge.")
        return
      end
      local valid, why = mikiedi.check_slug(name)
      if not valid then
        editor.alert(why)
        return
      end
      local text = editor.getText()
      local resp = mikiedi.call({ op = "sync", slug = name, content = text })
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
          mikiedi.publish_pages({ { slug = name, content = text } })
        end
      elseif v.action == "deleted-in-cadet" then
        if editor.confirm("This page no longer exists in Cadet memory. Delete it in SilverBullet too?\n\n" .. tostring(v.detail), { destructive = true }) then
          space.deletePage(name)
          editor.flashNotification("Mikiedi: page deleted from the space.")
        end
      elseif v.action == "conflict" then
        local cp = mikiedi.conflict_page(name, v, text)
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
        local exists, current = pcall(space.readPage, p.slug)
        if exists and type(current) == "string" then
          if current == p.content then
            table.insert(same, p.slug)
          else
            table.insert(kept, p.slug)
          end
        else
          space.writePage(p.slug, p.content)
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
  name = "Mikiedi: Delete page from Cadet",
  run = function()
    local ok, err = pcall(function()
      local name = editor.getCurrentPage()
      if mikiedi.is_excluded(name) then
        editor.alert("Mikiedi: library/config pages are not part of the bridge.")
        return
      end
      local valid, why = mikiedi.check_slug(name)
      if not valid then
        editor.alert(why)
        return
      end
      if not editor.confirm("DELETE '" .. name .. "' from Cadet memory?\n\nThis is guarded: it only goes through if Cadet's page still matches what the bridge last saw, and the previous version is snapshotted on the Cadet side before deletion. The SilverBullet copy is asked about separately.", { destructive = true }) then
        return
      end
      local pageResp = mikiedi.call({ op = "page", slug = name })
      local hash = pageResp.result.hash
      if hash == nil then
        if editor.confirm("This page does not exist in Cadet memory. Delete the SilverBullet copy?", { destructive = true }) then
          space.deletePage(name)
          editor.flashNotification("Mikiedi: local copy deleted (nothing existed in Cadet).")
        end
        return
      end
      local payload = { op = "delete", slug = name, baseHash = hash }
      local rf = mikiedi.refresh_flag()
      if rf ~= nil then payload.refresh = rf end
      local resp = mikiedi.call(payload)
      local r = resp.result.pages[1]
      if r.status == "deleted" then
        editor.flashNotification("Mikiedi: '" .. name .. "' deleted from Cadet memory." .. mikiedi.describe_refresh(resp.result.refresh))
        if editor.confirm("Also delete the SilverBullet copy of '" .. name .. "'?", { destructive = true }) then
          space.deletePage(name)
        end
      elseif r.status == "conflict" then
        local pr = mikiedi.call({ op = "page", slug = name })
        r.cadetContent = pr.result.content
        local cp = mikiedi.conflict_page(name, r, editor.getText())
        editor.alert("Mikiedi: Cadet's copy changed since the bridge last saw it — deletion refused, nothing was deleted. Conflict page: " .. cp)
      else
        editor.alert("Mikiedi delete result: " .. r.status .. " — " .. tostring(r.detail))
      end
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
        local okr, sbText = pcall(space.readPage, slug)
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
          space.writePage(slug, pr.result.content)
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
      "- **Mikiedi: Publish current page / Publish pages…** — validated, CAS-guarded publish.",
      "- **Mikiedi: Refresh from Cadet** — pull the canonical version with conflict safety.",
      "- **Mikiedi: Delete page from Cadet** — CAS-guarded deletion, pre-image kept.",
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
-- screens (Settings / Help / Changelog), dock switcher (left / right / bottom
-- / floating), and a live refresh indicator. The panel script talks to Lua
-- over invokeCommand polls; the bridge token never enters the panel iframe.
-- ---------------------------------------------------------------------------

local MIKIEDI_VERSION = "0.5.0"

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
  local excl = ""
  if type(opts.pullExclusions) == "table" then excl = table.concat(opts.pullExclusions, ", ") end
  local okX, xr = pcall(config.get, "mikiedi.pullExclusions", "")
  if (excl == "") and okX and type(xr) == "string" then excl = xr end
  return {
    bridgeUrl = url,
    autoRefresh = opts.autoRefresh,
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
  if not mikiedi.is_excluded(name) then
    local valid = mikiedi.check_slug(name)
    if valid then slug = name end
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

  local conflicts = {}
  local okS, sResp = pcall(mikiedi.call, { op = "status" })
  if okS and sResp.result and sResp.result.conflicts then conflicts = sResp.result.conflicts end

  local settings = {}
  local okSet, setResp = pcall(mikiedi.settings_snapshot)
  if okSet and type(setResp) == "table" then settings = setResp end

  return {
    version = MIKIEDI_VERSION,
    slug = slug,
    currentHash = currentHash,
    versions = versions,
    undoCount = undoCount,
    redoCount = redoCount,
    entries = entries,
    diffs = diffs,
    conflicts = conflicts,
    settings = settings,
    repo = MIKIEDI_REPO,
  }
end

mikiedi.panel_modes = { lhs = "0 0 340px", rhs = "0 0 340px", bhs = "0 0 240px", modal = "64px 25% 12% 25%" }

mikiedi.show_panel = function(slot)
  local ok, err = pcall(function()
    slot = slot or "rhs"
    local data = mikiedi.json(mikiedi.panel_payload())
    local mode = mikiedi.panel_modes[slot] or "0 0 340px"

    -- Sample the active theme's computed variables on the main document and
    -- inline them as a fallback: the client also injects the full theme CSS
    -- into the #sb-theme container on builds that support it, which loads
    -- after these definitions and wins there.
    local themeVars = ""
    pcall(function()
      local cs = js.window.getComputedStyle(js.window.document.documentElement)
      local names = {
        "--root-color", "--root-background-color", "--subtle-color",
        "--subtle-background-color", "--meta-color", "--meta-subtle-color",
        "--link-color", "--panel-border-color", "--modal-background-color",
        "--modal-border-color", "--text-field-background-color",
        "--tone-accent", "--tone-success", "--tone-success-soft",
        "--tone-warning", "--tone-warning-soft", "--tone-danger", "--tone-danger-soft",
        "--tone-info", "--tone-info-soft", "--ui-font", "--editor-monospace-font",
      }
      local defs = {}
      for _, n in ipairs(names) do
        local v = cs:getPropertyValue(n)
        if type(v) == "string" then
          v = v:gsub("^%s+", ""):gsub("%s+$", "")
          if v ~= "" then table.insert(defs, n .. ":" .. v) end
        end
      end
      if #defs > 0 then themeVars = ":root{" .. table.concat(defs, ";") .. "}" end
    end)

    local html = "<style>" .. themeVars .. [[
/* Uses SilverBullet theme variables; the #sb-theme container below is where
   the client injects the active theme's CSS into this panel iframe. */
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; }
#mikiedi-root { display: flex; flex-direction: column; height: 100%; font-family: var(--ui-font, sans-serif); font-size: 13px; color: var(--root-color, inherit); background: var(--root-background-color, transparent); }
.mk-icon, .mk-textbtn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; background: none; border: none; color: var(--subtle-color, #777); border-radius: 4px; cursor: pointer; font-family: inherit; font-size: 12px; padding: 0; }
.mk-icon { width: 24px; height: 24px; flex: 0 0 auto; }
.mk-icon:hover, .mk-textbtn:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); }
.mk-icon svg { width: 15px; height: 15px; display: block; }
.mk-icon.spinning svg { animation: mk-spin 0.9s linear infinite; }
.mk-icon.spinning { pointer-events: none; opacity: 0.7; }
@keyframes mk-spin { to { transform: rotate(360deg); } }

.mk-top { display: flex; align-items: center; justify-content: space-between; padding: 7px 8px 7px 12px; border-bottom: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); flex: 0 0 auto; }
.mk-title { display: flex; align-items: baseline; gap: 6px; cursor: pointer; user-select: none; }
.mk-title .mk-name { color: var(--tone-accent, var(--link-color, #0059b8)); font-weight: 700; font-size: 13.5px; }
.mk-title .mk-version { color: var(--meta-color, #999); font-size: 11px; position: relative; }
.mk-title .mk-version:hover { color: var(--root-color, inherit); }
.mk-dot { position: absolute; top: -3px; right: -6px; width: 7px; height: 7px; border-radius: 50%; background: var(--tone-danger, #b4232f); display: inline-block; }
.mk-top-actions { display: flex; align-items: center; gap: 2px; }

.mk-body { flex: 1 1 auto; overflow-y: auto; padding: 8px 10px; min-height: 0; }
.mk-screen { display: flex; flex-direction: column; gap: 8px; }
.mk-screen[hidden] { display: none; }

.mk-bottom { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; padding: 4px 8px; border-top: 1px solid var(--panel-border-color, rgba(128,128,128,.2)); background: var(--subtle-background-color, rgba(128,128,128,.06)); min-height: 34px; }
.mk-bottom-left, .mk-bottom-right { display: flex; align-items: center; gap: 4px; }
.mk-errdot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone-danger, #b4232f); display: inline-block; flex: 0 0 auto; cursor: help; }
.mk-tabs { display: flex; gap: 2px; margin-left: 4px; }
.mk-tab { background: none; border: none; color: var(--subtle-color, #777); font-family: inherit; font-size: 12px; padding: 3px 10px; border-radius: 4px; cursor: pointer; position: relative; }
.mk-tab:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); }
.mk-tab.active { background: var(--subtle-background-color, rgba(128,128,128,.12)); color: var(--root-color, inherit); font-weight: 600; }
.mk-tab .mk-badge { background: var(--tone-danger, #b4232f); color: #fff; border-radius: 7px; font-size: 9px; padding: 0 4px; margin-left: 4px; font-weight: 600; }

.mk-dockmenu { position: absolute; top: 34px; right: 6px; z-index: 50; background: var(--modal-background-color, #fff); border: 1px solid var(--modal-border-color, #ccc); border-radius: 6px; box-shadow: 0 4px 16px var(--modal-shadow-color, rgba(0,0,0,.2)); padding: 4px; display: flex; flex-direction: column; min-width: 170px; }
.mk-dockmenu[hidden] { display: none; }
.mk-dockmenu button { display: flex; align-items: center; gap: 8px; background: none; border: none; color: var(--root-color, inherit); font-family: inherit; font-size: 12px; text-align: left; padding: 6px 8px; border-radius: 4px; cursor: pointer; }
.mk-dockmenu button:hover { background: var(--subtle-background-color, rgba(128,128,128,.12)); }
.mk-dockmenu button.active { background: var(--subtle-background-color, rgba(128,128,128,.12)); font-weight: 600; }
.mk-dockmenu svg { width: 13px; height: 13px; color: var(--subtle-color, #777); flex: 0 0 auto; }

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
      <button class="mk-icon" data-act="dock" id="mk-dock" title="Dock panel — left, right, bottom, floating"></button>
      <button class="mk-icon" data-act="close" title="Close panel"></button>
      <div class="mk-dockmenu" id="mk-dockmenu" hidden></div>
    </div>
  </div>
  <div class="mk-body">
    <section class="mk-screen" id="mk-screen-logs">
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
  <div class="mk-bottom">
    <div class="mk-bottom-left">
      <button class="mk-icon" id="mk-refresh" title="Refresh — re-fetch log, versions and conflicts"></button>
      <span class="mk-errdot" id="mk-err" hidden></span>
      <button class="mk-icon" data-act="settings" id="mk-gear" title="Settings"></button>
      <div class="mk-tabs">
        <button class="mk-tab active" data-tab="logs">Logs</button>
        <button class="mk-tab" data-tab="conflicts">Conflicts<span class="mk-badge" id="mk-confcount" hidden></span></button>
      </div>
    </div>
    <div class="mk-bottom-right">
      <button class="mk-icon" data-act="issues" title="Report an issue"></button>
      <button class="mk-icon" data-act="repo" title="Repository home"></button>
      <button class="mk-textbtn" data-act="help" title="Help and guide">Help</button>
    </div>
  </div>
</div>
<script id="mk-data" type="application/json">]] .. data .. [[</script>
]]

    local script = [=[
const raw = JSON.parse(document.getElementById("mk-data").textContent);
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

const ICONS = {
  dock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  bug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6z"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M17.47 9c1.93-.2 3.53-1.9 3.53-4"/><path d="M22 13h-4"/><path d="M21 21c0-2.1-1.7-3.9-3.8-4"/></svg>',
  github: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>',
  left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></svg>',
  right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/></svg>',
  bottom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 15h18"/></svg>',
  float: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 3l18 18M21 3L3 21" opacity="0.35"/><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
};
for (const [act, svg] of Object.entries(ICONS)) {
  const btn = document.querySelector('[data-act="' + act + '"]');
  if (btn) btn.innerHTML = svg;
}
el("mk-refresh").innerHTML = ICONS.refresh;
el("mk-gear").innerHTML = ICONS.gear;
el("mk-version").textContent = "v" + (data.version || "0.0.0");

// --- state ---
let screen = "logs";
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
  if (name === "changelog") renderReleases();
}

function showErr(msg) {
  const dot = el("mk-err");
  dot.hidden = false;
  dot.title = "Bridge not reachable: " + msg + " (last checked " + new Date().toLocaleTimeString() + ")";
}
function clearErr() { el("mk-err").hidden = true; }

// --- update check (GitHub releases; cached ~1h in clientStore) ---
const UPD_KEY = "mikiedi.updates";
function verCmp(a, b) {
  const pa = String(a).split(/[.\-+]/), pb = String(b).split(/[.\-+]/);
  for (let i = 0; i < 3; i++) {
    const x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
    if (x !== y) return x - y;
  }
  return 0;
}
async function loadUpdates(force) {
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
function applyUpdateDot() {
  const dot = document.createElement("span");
  dot.className = "mk-dot";
  dot.id = "mk-updot";
  const old = el("mk-updot");
  if (old) old.remove();
  if (updates && updates.releases && updates.releases.length) {
    const latest = String(updates.releases[0].tag || "").replace(/^v/, "");
    if (latest && verCmp(latest, data.version || "0.0.0") > 0) {
      dot.title = "Update available: v" + latest + " — click to view changelog";
      el("mk-version").appendChild(dot);
    }
  }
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

function renderConflicts() {
  const list = el("mk-conflict-list");
  const conflicts = asArr(data.conflicts);
  const badge = el("mk-confcount");
  if (conflicts.length > 0) { badge.hidden = false; badge.textContent = String(conflicts.length); }
  else badge.hidden = true;
  if (conflicts.length === 0) {
    list.innerHTML = "<div class='mk-note'>No unresolved conflicts.</div>";
    return;
  }
  list.innerHTML = "";
  for (const c of conflicts) {
    const box = document.createElement("div");
    box.className = "mk-conflict";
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
      ["logRetentionAmount", el("mk-set-la").value],
      ["logRetentionUnit", el("mk-set-lu").value],
      ["versionRetentionAmount", el("mk-set-va").value],
      ["versionRetentionUnit", el("mk-set-vu").value],
    ];
    try {
      for (const [k, v] of fields) await call("config.persist", "mikiedi." + k, v);
      const tok = el("mk-set-token").value.trim();
      if (tok) await call("config.persist", "mikiedi.bridgeToken", tok);
      await call("editor.flashNotification", "Mikiedi: settings saved");
      await refreshData(false);
    } catch (e) {
      await call("editor.flashNotification", "Mikiedi: saving failed — " + (e && e.message ? e.message : e));
    }
    btn.disabled = false;
  });
}

function renderAll() {
  el("mk-version").textContent = "v" + (data.version || "0.0.0");
  applyUpdateDot();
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
    bridgeFails++;
    if (bridgeFails >= 2) showErr(e && e.message ? e.message : String(e));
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
    } else {
      showErr("bridge reports itself unreachable");
    }
    // Conflicts badge can change in the background
    const n = asArr(st.conflicts).length;
    const badge = el("mk-confcount");
    if (n > 0) { badge.hidden = false; badge.textContent = String(n); } else badge.hidden = true;
  } catch (e) {
    // One miss is not an outage (boot races, tab wake-ups); the dot needs two.
    bridgeFails++;
    setSpin(false);
    if (bridgeFails >= 2) showErr(e && e.message ? e.message : String(e));
  }
}

// --- header interactions ---
el("mk-ver").addEventListener("click", () => show("changelog"));
document.querySelector('[data-act="close"]').addEventListener("click", () => call("editor.invokeCommand", "Mikiedi: Hide panel"));

const dockMenu = el("mk-dockmenu");
function renderDockMenu() {
  const items = [
    ["lhs", "Left sidebar", ICONS.left],
    ["rhs", "Right sidebar", ICONS.right],
    ["bhs", "Bottom", ICONS.bottom],
    ["modal", "Floating window", ICONS.float],
  ];
  const cur = (data.settings && data.settings.dock) || "rhs";
  dockMenu.innerHTML = items.map(([slot, label, svg]) =>
    "<button data-slot='" + slot + "'" + (slot === cur ? " class='active'" : "") + ">" + svg + label + "</button>").join("");
  dockMenu.querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
    dockMenu.hidden = true;
    try {
      await call("config.persist", "mikiedi.dock", b.dataset.slot);
    } catch (e) {}
    await call("editor.invokeCommand", "Mikiedi: Dock panel", [b.dataset.slot]);
  }));
}
el("mk-dock").addEventListener("click", (ev) => {
  ev.stopPropagation();
  renderDockMenu();
  dockMenu.hidden = !dockMenu.hidden;
});
document.addEventListener("click", (ev) => {
  if (!dockMenu.hidden && !dockMenu.contains(ev.target) && ev.target !== el("mk-dock")) dockMenu.hidden = true;
});

// --- toolbar actions ---
document.querySelectorAll(".mk-bottom-right button").forEach((b) => {
  b.addEventListener("click", () => {
    const act = b.dataset.act;
    if (act === "settings") show("settings");
    else if (act === "help") show("help");
    else if (act === "issues") call("editor.openUrl", (data.repo || "") + "/issues");
    else if (act === "repo") call("editor.openUrl", data.repo || "");
  });
});
el("mk-gear").addEventListener("click", () => show("settings"));
el("mk-refresh").addEventListener("click", async () => {
  flashSpin(0);
  el("mk-refresh").classList.add("busy");
  await refreshData(true);
  el("mk-refresh").classList.remove("busy");
  if (screen === "changelog") await loadUpdates(true);
});
document.querySelectorAll(".mk-tab").forEach((t) => t.addEventListener("click", () => show(t.dataset.tab)));

// --- boot ---
renderAll();
renderSettings();
loadUpdates(false);
// The first syscall can race the panel's listener; give it a beat.
setTimeout(poll, 2500);
setInterval(poll, 30000);
]=]

    editor.showPanel(slot, mode, html, script)
  end)
  if not ok then editor.alert("Mikiedi error: " .. tostring(err)) end
end

command.define {
  name = "Mikiedi: Show panel",
  run = function()
    local ok, dock = pcall(config.get, "mikiedi.dock", "rhs")
    local slot = (ok and type(dock) == "string" and dock ~= "") and dock or "rhs"
    mikiedi.show_panel(slot)
    return true
  end,
}

command.define {
  name = "Mikiedi: Hide panel",
  hide = true,
  run = function()
    pcall(editor.hidePanel, "lhs")
    pcall(editor.hidePanel, "rhs")
    pcall(editor.hidePanel, "bhs")
    pcall(editor.hidePanel, "modal")
    return true
  end,
}

command.define {
  name = "Mikiedi: Dock panel",
  hide = true,
  run = function(args)
    local slot = "rhs"
    if type(args) == "table" then
      local a = args[1] or (args.arrayPart and args.arrayPart[1]) or ""
      a = tostring(a)
      if a == "lhs" or a == "rhs" or a == "bhs" or a == "modal" then slot = a end
    end
    for _, s in ipairs({ "lhs", "rhs", "bhs", "modal" }) do
      if s ~= slot then pcall(editor.hidePanel, s) end
    end
    mikiedi.show_panel(slot)
    return true
  end,
}

command.define {
  name = "Mikiedi: Panel data",
  hide = true,
  run = function()
    return mikiedi.panel_payload()
  end,
}

command.define {
  name = "Mikiedi: Panel poll",
  hide = true,
  run = function()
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
    return { bridgeOk = bridgeOk, conflicts = conflicts, lastRefreshAt = lastRefreshAt, pendingRefresh = pendingRefresh }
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
        local okr, sbText = pcall(space.readPage, slug)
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
        if pr.result.content ~= nil then space.writePage(slug, pr.result.content) end
      end
      pcall(space.deletePage, "Mikiedi/Conflicts/" .. slug)
    end)
    if not ok then return { ok = false, err = tostring(err) } end
    return { ok = true }
  end,
}

mikiedi.help_html = function()
  local parts = {
    [[<div><b>Mikiedi</b> is the bridge between this SilverBullet space and a Cadet assistant's memory store. Pages you publish here are validated, revision-guarded (CAS), snapshotted, journaled, and versioned on the Cadet side. Conflicts are preserved, never auto-resolved. This space is a front-end: Cadet's copy is the canonical one.</div>]],
    [[<div><h3>Panel layout</h3><ul>
<li><b>Header:</b> the version badge opens the changelog screen; the panel icon moves the panel (left / right / bottom / floating); X closes it. Your placement is remembered.</li>
<li><b>Bottom bar:</b> the circular arrow refreshes (it also spins on its own while a sync runs in the background, and turns into a red dot when the bridge is unreachable), the gear opens Settings, and the tabs switch between Logs and Conflicts. The bug icon opens the issue tracker, the cat icon the repository, and Help opens this screen.</li>
</ul></div>]],
    [[<div><h3>Logs tab</h3><ul>
<li><b>Versions</b> — the current page's recorded history; the diff viewer compares any two of the ten most recent states. Undo/redo step the Cadet copy back and forward.</li>
<li><b>Operation log</b> — recent bridge operations; click a row to open that page.</li>
</ul></div>]],
    [[<div><h3>Commands</h3><ul>
<li><code>Mikiedi: Pull all pages from Cadet</code> — fetch the whole store into this space (local edits never overwritten).</li>
<li><code>Mikiedi: Publish current page</code> / <code>Publish pages…</code> — validated, CAS-guarded publish.</li>
<li><code>Mikiedi: Refresh from Cadet</code> — pull the canonical version with conflict safety.</li>
<li><code>Mikiedi: Delete page from Cadet</code> — CAS-guarded deletion, pre-image kept.</li>
<li><code>Mikiedi: Apply retention now</code> — prune the Cadet-side log and versions per Settings.</li>
<li><code>Mikiedi: Status</code> / <code>Mikiedi: Adopt Cadet state</code> — sync diagnostics and baseline recording.</li>
</ul></div>]],
    [[<div><h3>Settings</h3><ul>
<li><b>Bridge URL + token</b> — the Cadet ingress endpoint and its bearer token. The token is write-only: it is never displayed back.</li>
<li><b>Pull exclusions</b> — slug prefixes the Pull command will not fetch.</li>
<li><b>Retention</b> — separate policy for the log (the operation journal) and versions (full page copies behind diffs and undo/redo). Each takes an amount plus a unit, or <code>forever</code> / <code>never</code>. <code>never</code> on the log stops recording; <code>never</code> on versions disables undo/redo.</li>
</ul></div>]],
    [[<div><h3>Root pages</h3><div>The assistant's workspace-root files — <code>now</code>, <code>soul</code>, <code>identity</code>, <code>heartbeat</code> — are included as regular editable pages. They have no frontmatter and cannot be deleted through the bridge; publishing them writes straight back to the assistant's live state files.</div></div>]],
    [[<div><h3>Multiple tabs / sessions</h3><div>If two SilverBullet tabs have the same page open, publishing from a stale tab is refused with a 'refresh first' advisory inside a short window after the other tab's publish. Nothing is overwritten silently; refresh and publish again.</div></div>]],
    [[<div>Repo: <a href="]] .. MIKIEDI_REPO .. [[" target="_blank">]] .. MIKIEDI_REPO .. [[</a></div>]],
  }
  return table.concat(parts, "\n")
end

local function apply_undo_redo(label, op)
  local name = editor.getCurrentPage()
  if mikiedi.is_excluded(name) then
    editor.alert("Mikiedi: library/config pages are not part of the bridge.")
    return
  end
  local valid, why = mikiedi.check_slug(name)
  if not valid then
    editor.alert(why)
    return
  end
  if not editor.confirm(label .. " the Cadet copy of '" .. name .. "' to its previous state?\n\nThe local copy is replaced with the restored Cadet version (your unpublished local edits to this page would be lost).", { destructive = true }) then
    return
  end
  local resp = mikiedi.call({ op = op, slug = name })
  local r = resp.result.pages[1]
  if r.status == "published" then
    local pr = mikiedi.call({ op = "page", slug = name })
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
