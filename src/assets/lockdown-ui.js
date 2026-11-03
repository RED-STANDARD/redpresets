// Lock-down tool UI. All processing happens here, in the browser.
// The only fetches are same-origin static files (rules + samples).
import { lockdown, toCodexToml, ENGINE_VERSION } from './lockdown.js';
import { formatJson, highlight, codeTokens, tooBigToHighlight } from './highlight.js';
const mdc = t => esc(codeTokens(t)).replace(/`([^`]+)`/g, '<code>$1</code>');

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// [label, badge class, icon]. Only a flag we set counts as "applied". The results
// notice says once that flags are unverified, so the labels don't repeat it.
const STATUS = {
  locked: ['Read-only flag applied', 'read', 'lock'],
  already: ['Read-only flag already set', 'read', 'lock'],
  readonly: ['Documented as read-only', 'read', 'info'],
  'unsafe-version': ['Unsafe version: update it', 'stop', 'warn'],
  'no-readonly': ['No read-only mode', 'noro', 'no'],
  unknown: ['Unknown: not changed', 'unknown', 'q'],
  deprecated: ['Deprecated: replace it', 'stop', 'no'],
  invalid: ['Invalid entry', 'stop', 'x']
};
// Count-safe labels: "1 locked", "8 locked", "2 with no read-only mode".
const SHORT = { locked: 'locked', already: 'already read-only', readonly: 'read-only by docs', 'unsafe-version': 'on an unsafe version', 'no-readonly': 'with no read-only mode', unknown: 'unknown', deprecated: 'deprecated', invalid: 'invalid' };
const ORDER = ['invalid', 'unsafe-version', 'deprecated', 'no-readonly', 'unknown', 'locked', 'already', 'readonly'];
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const PROBLEM = new Set(['invalid', 'unsafe-version', 'deprecated', 'no-readonly', 'unknown']);
const icon = n => `<span class="i i-${n}" aria-hidden="true"></span>`;
const badge = (s, prefix = '') => { const [l, c, i] = STATUS[s] || [s, 'none', 'q']; return `<span class="badge ${c} sm">${icon(i)}${prefix}${esc(l)}</span>`; };

let rules = null, rulesError = 'Could not load the server rules. Reload the page and try again.';
const rulesReady = fetch('/assets/rules.json', { cache: 'no-cache' })
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(j => {
    if (j.engine_version !== ENGINE_VERSION) { rulesError = 'This page is out of date: the tool and its rules are different versions. Hard-reload the page (Shift + Reload) and try again.'; return; }
    rules = j.rules;
  })
  .catch(() => { rules = null; });

const files = new Map();
const PREVIEW_LINES = 400, LIST_ROWS = 200;
let restRows = null;
const code = (id, text, file, base) => {
  files.set(id, { text, file });
  if (tooBigToHighlight(text, base)) {
    // Laying out megabytes of text takes the browser seconds, so show the start only.
    const lines = text.split('\n'), shown = lines.slice(0, PREVIEW_LINES).join('\n');
    const more = lines.length > PREVIEW_LINES ? ` Showing the first ${PREVIEW_LINES} of ${lines.length.toLocaleString('en-US')} lines; Copy and Download give the whole file.` : '';
    return `<div class="code plain"><div class="code-file">${esc(file)}</div><div class="code-actions"><button class="copy" type="button" data-full="${id}" aria-label="Copy ${esc(file)}">Copy</button><button class="dl" type="button" data-dl="${id}" aria-label="Download ${esc(file)}">Download</button></div><p class="small muted diff-skip" role="note">Diff skipped for large output; Copy/Download still work.${more}</p><pre><code>${esc(shown)}</code></pre></div>`;
  }
  return `<div class="code${base != null ? ' diff' : ''}"><div class="code-file">${esc(file)}</div><div class="code-actions"><button class="copy" type="button" aria-label="Copy ${esc(file)}">Copy</button><button class="dl" type="button" data-dl="${id}" aria-label="Download ${esc(file)}">Download</button></div><pre><code>${highlight(text, { base })}</code></pre></div>`;
};
const baseName = p => p.split('/').pop();
const mcpTab = (text, base) => code('mcp', text, 'mcp.json', base) + `<p class="small muted">Same format you pasted.${tooBigToHighlight(text, base) ? '' : ' Lines marked <strong>+</strong> are new or changed; struck-through lines marked <strong>−</strong> are what they replaced. Copy and Download leave those out.'} Comments and trailing commas from your paste are dropped.</p>`;

function markdownSummary(res, results) {
  const lines = [`Checked ${plural(results.length, 'MCP server')} with redpresets.dev (unverified presets; read-only credentials still required):`, ''];
  for (const r of results) lines.push(`- \`${r.name}\`: ${SHORT[r.status] || r.status}${r.ctx.changes.length ? ` (${r.ctx.changes.join('; ')})` : ''}`);
  return lines.join('\n') + '\n';
}

function render(res) {
  files.clear();
  const results = [...res.results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const summary = ORDER.filter(s => res.counts[s]).map(s => `<span class="sum-item s-${s}"><strong>${res.counts[s]}</strong> ${esc(SHORT[s])}</span>`).join('');
  const item = r => {
    const tool = r.tool ? `<a href="/tools/${esc(r.tool.slug)}/">${esc(r.tool.name)}</a>` : '<span class="muted">not in directory</span>';
    const changes = r.ctx.changes.map(c => `<li class="chg"><span class="sr">Changed: </span>${(m => m ? `${esc(m[1])} <code>${esc(m[2])}</code>` : `<code>${esc(c)}</code>`)(/^(Added header|Added|Set|Removed|Replaced) (.+)$/.exec(c))}</li>`).join('');
    const warns = r.ctx.warnings.map(w => `<li class="${w.startsWith('Credential:') ? 'muted' : 'wrn'}">${mdc(w)}</li>`).join('');
    return `<li data-status="${esc(r.status)}"><details${PROBLEM.has(r.status) || r.ctx.warnings.some(w => w.startsWith('Credential check')) ? ' open' : ''}><summary class="rh"><code>${esc(r.name)}</code>${badge(r.status)}<span class="small muted meta">${esc(r.transport)} · ${tool}${r.scope ? ` · <code>${esc(r.scope)}</code>` : ''}</span></summary>${changes || warns ? `<ul>${changes}${warns}</ul>` : '<p class="small muted">No changes.</p>'}</details></li>`;
  };
  // Thousands of rows take the browser a while to lay out; problems sort first, so show those
  // rows and render the rest on request.
  const items = results.slice(0, LIST_ROWS).map(item).join('');
  restRows = results.length > LIST_ROWS ? () => results.slice(LIST_ROWS).map(item).join('') : null;
  const perms = res.claudeSettings.permissions;
  // Only the permissions block: pasting a whole settings.json over yours would wipe your other settings.
  const snippet = { permissions: Object.fromEntries(Object.entries(perms).filter(([, v]) => Array.isArray(v) && v.length)) };
  let tomlBase = null;
  if (!tooBigToHighlight(res.codexToml)) try { tomlBase = toCodexToml(Object.fromEntries(Object.entries(res.originalServers).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)))); } catch { tomlBase = null; }
  const tabsDef = [
    ['mcp.json', mcpTab(formatJson(res.output) + '\n', formatJson(res.original) + '\n')],
    ['config.toml', code('toml', res.codexToml, 'config.toml', tomlBase) + '<p class="small muted">For Codex: <code>~/.codex/config.toml</code>.</p>'],
    ['Deny list', perms.deny.length || perms.ask?.length
      ? code('deny', JSON.stringify(snippet, null, 2) + '\n', 'claude-permissions-snippet.json') + `<p class="small muted">For Claude Code. <strong>Merge, don't replace:</strong> add these entries to the <code>permissions</code> lists in your <code>.claude/settings.json</code> and keep everything else in that file. ${perms.deny.length ? '<code>deny</code> blocks every tool from servers we could not lock.' : ''} ${perms.ask?.length ? '<code>ask</code> prompts before tools from servers that are read-only only by their docs.' : ''}</p>`
      : '<p class="muted">Nothing to deny: we set a read-only flag on every server.</p>']
  ];
  res.files.forEach((f, i) => tabsDef.push([baseName(f.path), code('f' + i, f.content, baseName(f.path)) + `<p class="small muted">The locked config points to this file (<code>${esc(f.path)}</code>). Save it there.</p>`]));
  const tabs = `<div class="tabs" data-tabs><div role="tablist" aria-label="Output">${tabsDef.map(([l], i) => `<button role="tab" id="o-t${i}" aria-controls="o-p${i}" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${esc(l)}</button>`).join('')}</div>${tabsDef.map(([, h], i) => `<div role="tabpanel" id="o-p${i}" aria-labelledby="o-t${i}"${i ? ' hidden' : ''}>${h}</div>`).join('')}</div>`;
  files.set('md', { text: markdownSummary(res, results), file: 'lockdown-summary.md' });
  $('out').classList.remove('stale');
  $('out').innerHTML = `<h2 class="sr" id="results-h" tabindex="-1">Results</h2>
    <div class="stale-bar" hidden>${icon('warn')}<span>Input changed, run again. Copy and Download are off until you do.</span><button type="button" class="btn sm" data-rerun>Run again</button></div>
    <div class="summary-bar"><div class="sum">${summary}</div><button type="button" class="btn ghost sm" data-copy-md>Copy summary as Markdown</button></div>
    <p class="notice small">${icon('info')}<span>${results.some(r => r.status === 'locked' || r.status === 'already' || r.status === 'readonly')
      ? '<strong>What "locked" means:</strong> we recognized every part of how the server starts and switched on its documented read-only setting. The settings come from vendor docs, not our tests, so review the changes and give every server a read-only credential too. Anything we didn\'t recognize is unchanged and on the deny list.'
      : '<strong>Nothing was locked.</strong> We could not set a read-only flag on any of these servers, so the deny list blocks them. Give every server a read-only credential.'}</span></p>
    ${tabs}
    <h3 class="details-h">Per-server details</h3>
    <ul class="results">${items}</ul>${restRows ? `<p class="small muted more-rows">Showing ${LIST_ROWS} of ${results.length.toLocaleString('en-US')} servers, problems first. <button type="button" class="linkish" data-more-rows>Show all</button></p>` : ''}`;
  window.redInitTabs && window.redInitTabs($('out'));
  const st = $('ld-status');
  if (st) st.textContent = `${plural(results.length, 'server')} checked: ` + ORDER.filter(s => res.counts[s]).map(s => `${res.counts[s]} ${SHORT[s]}`).join(', ') + '.';
  $('lock-grid')?.classList.add('ran');
  ran = true;
}
let ran = false;

// Back to the empty state: no stale results (or tokens in them) next to an error.
function resetOut() {
  files.clear(); ran = false; restRows = null;
  $('out').classList.remove('stale');
  $('cfg').removeAttribute('aria-invalid');
  $('cfg').setAttribute('aria-describedby', 'cfg-help');
  $('out').innerHTML = $('out').dataset.empty || '';
  const st = $('ld-status'); if (st) st.textContent = '';
}

// The error goes where results would appear, so it's on screen right after clicking.
function friendly(msg) {
  if (/call stack|too much recursion/i.test(msg)) msg = 'That config is nested too deeply. Paste just the MCP servers.';
  const m = /^That is not valid JSON: (.*)$/.exec(msg);
  if (!m) return esc(msg);
  const where = /\(line (\d+),? column (\d+)\)/.exec(m[1]);
  const cut = /end of (JSON )?input|Unterminated/i.test(m[1]);
  const raw = m[1].replace(/\s*\(line \d+,? column \d+\)/, '').replace(/ in JSON at position \d+/, '');
  return `That's not valid JSON yet${where ? `: look near <strong>line ${where[1]}, column ${where[2]}</strong>` : ''}. ${cut ? 'It looks cut off. Missing a <code>}</code> or a closing quote?' : 'Check for a missing comma, quote or bracket there.'} <details class="small muted why"><summary>Details</summary>${esc(raw)}</details>`;
}
const EMPTY = 'Paste an mcp.json first, or load a sample.';
function showError(msg) {
  resetOut();
  if (msg === EMPTY) {
    // Nothing pasted is not an error: no red, no alert.
    $('out').innerHTML = `<div id="err" class="card soft nothing" role="status" tabindex="-1"><p><strong>Nothing to check yet.</strong> Paste your mcp.json, or <button type="button" class="linkish" data-open-samples>try a sample</button>.</p></div>`;
    $('cfg').focus();
    return;
  }
  $('out').innerHTML = `<div id="err" class="error" role="alert" tabindex="-1">${icon('warn')}<div><p><strong>We couldn't read that.</strong> ${friendly(msg)}</p><p class="small"><button type="button" class="linkish" data-open-samples>Try a sample</button> to see the format.</p></div></div>`;
  $('cfg').setAttribute('aria-invalid', 'true');
  $('cfg').setAttribute('aria-describedby', 'cfg-help err');
  if (matchMedia('(max-width: 900px)').matches) $('err').focus();
}

async function run(focusResults = false) {
  $('samples')?.removeAttribute('open');
  await rulesReady;
  try {
    if (!rules) throw new Error(rulesError);
    const text = $('cfg').value;
    if (!text.trim()) throw new Error(EMPTY);
    render(lockdown(text, rules));
    if (focusResults) {
      $('results-h')?.focus({ preventScroll: true });
      // Results start just below the sticky header (scroll-margin-top), not under it.
      if ($('out').getBoundingClientRect().top < 70 || $('out').getBoundingClientRect().top > innerHeight * 0.6) $('out').scrollIntoView({ block: 'start' });
    }
  } catch (e) { showError(e.message); }
}

$('run').addEventListener('click', () => run(true));
// Esc closes the sample menu and puts focus back on its button.
document.addEventListener('keydown', e => {
  const m = $('samples');
  if (e.key === 'Escape' && m?.open) { m.open = false; m.querySelector('summary').focus(); }
});
$('cfg').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
$('clear')?.addEventListener('click', () => { $('cfg').value = ''; resetOut(); $('lock-grid')?.classList.remove('ran'); $('cfg').focus(); });
// Results that no longer match the box are marked stale, and can't be copied or downloaded.
$('cfg').addEventListener('input', () => {
  if (!ran || $('out').classList.contains('stale')) return;
  $('out').classList.add('stale');
  $('out').querySelector('.stale-bar')?.removeAttribute('hidden');
  for (const b of $('out').querySelectorAll('.copy, .dl, [data-copy-md]')) b.disabled = true;
});
$('out').dataset.empty = $('out').innerHTML;
// Don't leave a pasted config (and any token in it) sitting in the page or the back/forward cache.
addEventListener('pagehide', () => { $('cfg').value = ''; resetOut(); });

$('out').addEventListener('click', async e => {
  if (e.target.closest('[data-rerun]')) { run(true); return; }
  if (e.target.closest('[data-open-samples]')) { const m = $('samples'); m.open = true; m.querySelector('summary').focus(); return; }
  if ($('out').classList.contains('stale') && e.target.closest('.copy, .dl, [data-copy-md]')) { e.stopPropagation(); return; }
  const dl = e.target.closest('[data-dl]');
  if (dl) {
    const f = files.get(dl.dataset.dl); if (!f) return;
    const url = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: f.file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const moreBtn = e.target.closest('[data-more-rows]');
  if (moreBtn) { if (restRows) $('out').querySelector('.results').insertAdjacentHTML('beforeend', restRows()); restRows = null; moreBtn.closest('p').remove(); return; }
  const full = e.target.closest('.copy[data-full]');
  if (full) {
    // The block shows a preview only; copy the whole file (site.js would copy the preview).
    e.stopPropagation();
    try { await navigator.clipboard.writeText(files.get(full.dataset.full).text); full.textContent = 'Copied'; full.classList.add('done'); } catch { full.textContent = 'Use Download'; }
    setTimeout(() => { full.textContent = 'Copy'; full.classList.remove('done'); }, 1600);
    return;
  }
  const md = e.target.closest('[data-copy-md]');
  if (md) {
    try { await navigator.clipboard.writeText(files.get('md').text); md.textContent = 'Copied ✓'; } catch { md.textContent = 'Copy failed'; }
    setTimeout(() => { md.textContent = 'Copy summary as Markdown'; }, 1500);
  }
});

const SAMPLES = { mixed: '/assets/sample-claude-mixed.mcp.json', cursor: '/assets/sample-cursor-jsonc.mcp.json' };
for (const b of document.querySelectorAll('[data-sample]')) b.addEventListener('click', async () => {
  try {
    const r = await fetch(SAMPLES[b.dataset.sample], { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    $('cfg').value = await r.text();
  } catch { showError('Could not load the sample.'); return; }
  run(true);
});
