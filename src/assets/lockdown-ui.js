// Lock-down tool UI. All processing happens here, in the browser.
// The only fetches are same-origin static files (rules + samples).
import { lockdown, toCodexToml, ENGINE_VERSION } from './lockdown.js';
import { formatJson, highlight } from './highlight.js';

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
const SHORT = { locked: 'flag applied', already: 'already set', readonly: 'documented read-only', 'unsafe-version': 'unsafe version', 'no-readonly': 'no read-only mode', unknown: 'unknown', deprecated: 'deprecated', invalid: 'invalid' };
const ORDER = ['invalid', 'unsafe-version', 'deprecated', 'no-readonly', 'unknown', 'locked', 'already', 'readonly'];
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
const code = (id, text, file, base) => {
  files.set(id, { text, file });
  return `<div class="code${base != null ? ' diff' : ''}"><div class="code-file">${esc(file)}</div><div class="code-actions"><button class="copy" type="button" aria-label="Copy ${esc(file)}">Copy</button><button class="dl" type="button" data-dl="${id}" aria-label="Download ${esc(file)}">Download</button></div><pre><code>${highlight(text, { base })}</code></pre></div>`;
};
const baseName = p => p.split('/').pop();

function markdownSummary(res, results) {
  const lines = [`Locked down ${results.length} MCP server${results.length === 1 ? '' : 's'} with redpresets.dev (unverified presets; read-only credentials still required):`, ''];
  for (const r of results) lines.push(`- \`${r.name}\`: ${SHORT[r.status] || r.status}${r.ctx.changes.length ? ` (${r.ctx.changes.join('; ')})` : ''}`);
  return lines.join('\n') + '\n';
}

function render(res) {
  files.clear();
  const results = [...res.results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const summary = ORDER.filter(s => res.counts[s]).map(s => `<span class="sum-item s-${s}"><strong>${res.counts[s]}</strong> ${esc(SHORT[s])}</span>`).join('<span aria-hidden="true">·</span>');
  const items = results.map(r => {
    const tool = r.tool ? `<a href="/tools/${esc(r.tool.slug)}/">${esc(r.tool.name)}</a>` : '<span class="muted">not in directory</span>';
    const changes = r.ctx.changes.map(c => `<li class="chg"><span class="sr">Changed: </span><code>${esc(c)}</code></li>`).join('');
    const warns = r.ctx.warnings.map(w => `<li class="${w.startsWith('Credential:') ? 'muted' : 'wrn'}">${esc(w)}</li>`).join('');
    return `<li data-status="${esc(r.status)}"><details${PROBLEM.has(r.status) || r.ctx.warnings.some(w => w.startsWith('Credential check')) ? ' open' : ''}><summary class="rh"><code>${esc(r.name)}</code>${badge(r.status)}<span class="small muted">${esc(r.transport)} · ${tool}</span></summary>${changes || warns ? `<ul>${changes}${warns}</ul>` : '<p class="small muted">No changes.</p>'}</details></li>`;
  }).join('');
  const perms = res.claudeSettings.permissions;
  let tomlBase = null;
  try { tomlBase = toCodexToml(Object.fromEntries(Object.entries(res.originalServers).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)))); } catch { tomlBase = null; }
  const tabsDef = [
    ['mcp.json', code('mcp', formatJson(res.output) + '\n', 'mcp.json', formatJson(res.original) + '\n') + '<p class="small muted">Same format you pasted. Lines marked <strong>+</strong> are new or changed; struck-through lines marked <strong>−</strong> are what they replaced. Copy and Download leave those out.</p>'],
    ['config.toml', code('toml', res.codexToml, 'config.toml', tomlBase) + '<p class="small muted">For Codex: <code>~/.codex/config.toml</code>.</p>'],
    ['Deny list', perms.deny.length || perms.ask?.length
      ? code('deny', formatJson(res.claudeSettings) + '\n', 'settings.json') + `<p class="small muted">For Claude Code: <code>.claude/settings.json</code>. ${perms.deny.length ? '<code>deny</code> blocks every tool from servers we could not lock.' : ''} ${perms.ask?.length ? '<code>ask</code> prompts before tools from servers that are read-only only by their docs.' : ''}</p>`
      : '<p class="muted">Nothing to deny: we set a read-only flag on every server.</p>']
  ];
  res.files.forEach((f, i) => tabsDef.push([baseName(f.path), code('f' + i, f.content, baseName(f.path)) + `<p class="small muted">The locked config points to this file (<code>${esc(f.path)}</code>). Save it there.</p>`]));
  const tabs = `<div class="tabs" data-tabs><div role="tablist" aria-label="Output">${tabsDef.map(([l], i) => `<button role="tab" id="o-t${i}" aria-controls="o-p${i}" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${esc(l)}</button>`).join('')}</div>${tabsDef.map(([, h], i) => `<div role="tabpanel" id="o-p${i}" aria-labelledby="o-t${i}"${i ? ' hidden' : ''}>${h}</div>`).join('')}</div>`;
  files.set('md', { text: markdownSummary(res, results), file: 'lockdown-summary.md' });
  $('out').innerHTML = `<h2 class="sr" id="results-h" tabindex="-1">Results</h2>
    <div class="summary-bar"><div class="sum">${summary}</div><button type="button" class="btn ghost sm" data-copy-md>Copy summary as Markdown</button></div>
    <p class="notice small">${icon('info')}<span>${results.some(r => r.status === 'locked' || r.status === 'already' || r.status === 'readonly')
      ? '<strong>Unverified.</strong> Flags come from vendor docs, not our tests. Review the changes, then give every server a read-only credential. This is not a security guarantee.'
      : '<strong>Nothing was locked.</strong> We could not set a read-only flag on any of these servers, so the deny list blocks them. Give every server a read-only credential.'}</span></p>
    ${tabs}
    <h3 class="details-h">Per-server details</h3>
    <ul class="results">${items}</ul>`;
  window.redInitTabs && window.redInitTabs($('out'));
  const st = $('ld-status');
  if (st) st.textContent = `${results.length} server${results.length === 1 ? '' : 's'} checked: ` + ORDER.filter(s => res.counts[s]).map(s => `${res.counts[s]} ${SHORT[s]}`).join(', ') + '.';
}

// Back to the empty state: no stale results (or tokens in them) next to an error.
function resetOut() {
  files.clear();
  $('out').innerHTML = $('out').dataset.empty || '';
  const st = $('ld-status'); if (st) st.textContent = '';
}

function showError(msg) {
  resetOut();
  const err = $('err');
  err.innerHTML = `${icon('warn')}<span><strong>Error:</strong> ${esc(msg)}</span>`; err.hidden = false;
}

async function run(focusResults = false) {
  $('err').hidden = true;
  await rulesReady;
  try {
    if (!rules) throw new Error(rulesError);
    const text = $('cfg').value;
    if (!text.trim()) throw new Error('Paste an mcp.json first, or load a sample.');
    render(lockdown(text, rules));
    if (focusResults) $('results-h')?.focus();
  } catch (e) { showError(e.message); }
}

$('run').addEventListener('click', () => run(true));
$('cfg').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
$('clear')?.addEventListener('click', () => { $('cfg').value = ''; $('err').hidden = true; resetOut(); $('cfg').focus(); });
$('out').dataset.empty = $('out').innerHTML;
// Don't leave a pasted config (and any token in it) sitting in the page or the back/forward cache.
addEventListener('pagehide', () => { $('cfg').value = ''; resetOut(); });

$('out').addEventListener('click', async e => {
  const dl = e.target.closest('[data-dl]');
  if (dl) {
    const f = files.get(dl.dataset.dl); if (!f) return;
    const url = URL.createObjectURL(new Blob([f.text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: f.file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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
