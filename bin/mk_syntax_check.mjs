// Mikiedi syntax check — validates BOTH layers of the panel script:
//   1. the assembled panel script (part A + part B) via new Function
//   2. the ARBITER's runtime textContent (string-concatenated inner script
//      built by ensureMobileDockSync) — a broken inner script compiles fine
//      as a string and only fails SILENTLY in the browser (no arbiter, no
//      arbitration, no fixTopBar — paid 12/03, v0.5.14 round).
// Usage: bun bin/mk_syntax_check.mjs [path/to/Mikiedi.md]
import fs from 'fs';
const path = process.argv[2] || 'Mikiedi.md';
const src = fs.readFileSync(path, 'utf8');

// -- assemble panel script: part A (two [=[...]=] chunks) + part B (quoted lines)
const a_pos = src.indexOf('mikiedi_panel_script_a');
const a_start = src.indexOf('[=[', a_pos) + 3;
const segA = src.slice(a_start);
const e1 = segA.indexOf(']=]'); const c1 = segA.slice(0, e1);
const o2 = segA.indexOf('[=[', e1) + 3; const e2 = segA.indexOf(']=]', o2);
const partA = c1 + '\n' + segA.slice(o2, e2);
const b_i = src.indexOf('mikiedi_panel_script_b = table.concat({');
const lines = src.slice(b_i).split('\n');
const end = lines.findIndex(l => l.trim().startsWith('}, "'));
const buf = [];
for (const line of lines.slice(1, end)) {
  const s = line.trim();
  if (s === '') { buf.push(''); continue; }
  if (s.startsWith('--')) continue;
  if (s.startsWith('"')) {
    let t = s.replace(/[,+]+$/, '').trim();
    if (t.endsWith('";')) t = t.slice(0, -1);
    buf.push(JSON.parse(t));
  }
}
const panel = partA + '\n' + buf.join('\n');
try { new Function(panel); console.log('panel script: OK'); }
catch (e) { console.log('panel script: SYNTAX-ERR ' + e.message + ' @' + (e.stack || '').split('\n')[1]); process.exitCode = 1; }

// -- arbiter runtime text: eval the s.textContent chain with meSlot stubbed
const i = panel.indexOf('s.textContent =');
const j = panel.indexOf('parent.document.head.appendChild(s);', i);
let chain = panel.slice(i, j)
  .replace(/\bs\.textContent\s*=\s*/, 'module.exports = ')
  .replace(/parent\.document\.head\.appendChild\(s\);?\s*$/, ';');
const tmp = '/tmp/mk_arb_chain_' + process.pid + '.mjs';
fs.writeFileSync(tmp, 'const meSlot = "rhs";\n' + chain);
try {
  const text = (await import(tmp)).default;
  fs.writeFileSync('/tmp/mk_arb_text.js', text);
  try { new Function(text); console.log('arbiter script: OK (len ' + text.length + ')'); }
  catch (e) { console.log('arbiter script: SYNTAX-ERR ' + e.message + ' @' + (e.stack || '').split('\n')[1]); process.exitCode = 1; }
} catch (e) { console.log('arbiter chain eval failed: ' + e.message); process.exitCode = 1; }
finally { fs.rmSync(tmp, { force: true }); }
