// Lock-down tool UI. All processing happens here, in the browser.
// The only fetches are same-origin static files (rules + samples).
import { lockdown } from './lockdown.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// [label, badge class, icon]. Read-only states share one look; problems never use brand red.
const STATUS = {
  locked: ['Locked to read-only', 'read', 'lock'],
  already: ['Already read-only', 'read', 'lock'],
  readonly: ['Read-only by design', 'read', 'lock'],
  'no-readonly': ['No read-only mode', 'warn', 'pen'],
  unknown: ['Unknown server', 'unknown', 'q'],
  deprecated: ['Deprecated — replace', 'stop', 'no'],
  invalid: ['Invalid entry', 'stop', 'x'],
  disabled: ['Disabled', 'none', 'no']
};
const ORDER = ['invalid', 'deprecated', 'no-readonly', 'unknown', 'locked', 'already', 'readonly', 'disabled'];
const icon = n => `<span class="i i-${n}" aria-hidden="true"></span>`;
const badge = (s, prefix = '') => { const [l, c, i] = STATUS[s] || [s, 'none', 'q']; return `<span class="badge ${c} sm">${icon(i)}${prefix}${esc(l)}</span>`; };

let rules = null;
const rulesReady = fetch('/assets/rules.json')
  .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then(j => { rules = j.rules; })
  .catch(() => { rules = null; });

const code = (text, file) => `<div class="code"><div class="code-file">${esc(file)}</div><button class="copy" type="button" aria-label="Copy ${esc(file)}">Copy</button><pre><code>${esc(text)}</code></pre></div>`;

function render(res) {
  const results = [...res.results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const summary = ORDER.filter(s => res.counts[s]).map(s => badge(s, `${res.counts[s]} × `)).join('');
  const items = results.map(r => {
    const tool = r.tool ? `<a href="/tools/${esc(r.tool.slug)}/">${esc(r.tool.name)}</a>` : '<span class="muted">not in directory</span>';
    const changes = r.ctx.changes.map(c => `<li class="chg"><span class="sr">Changed: </span><code>${esc(c)}</code></li>`).join('');
    const warns = r.ctx.warnings.map(w => `<li class="${w.startsWith('Credential:') ? 'muted' : 'wrn'}">${esc(w)}</li>`).join('');
    return `<li data-status="${esc(r.status)}"><div class="rh"><code>${esc(r.name)}</code>${badge(r.status)}<span class="small muted">${esc(r.transport)} · ${tool}</span></div>${changes || warns ? `<ul>${changes}${warns}</ul>` : ''}</li>`;
  }).join('');
  const deny = res.claudeSettings.permissions.deny;
  const tabsDef = [
    ['Locked mcp.json', code(res.outputText, 'mcp.json (same format you pasted)')],
    ['Codex config.toml', code(res.codexToml, '~/.codex/config.toml')],
    ['Claude Code deny list', deny.length ? code(JSON.stringify(res.claudeSettings, null, 2), '.claude/settings.json') + '<p class="small muted">Blocks every tool from servers we could not lock. Switch <code>deny</code> to <code>ask</code> if you want to approve calls one by one.</p>' : '<p class="muted">Nothing to deny — every server was locked or is read-only.</p>']
  ];
  for (const f of res.files) tabsDef.push([f.path, code(f.content, f.path) + '<p class="small muted">The locked config points to this file. Save it next to your config.</p>']);
  const tabs = `<div class="tabs" data-tabs><div role="tablist" aria-label="Output">${tabsDef.map(([l], i) => `<button role="tab" id="o-t${i}" aria-controls="o-p${i}" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${esc(l)}</button>`).join('')}</div>${tabsDef.map(([, h], i) => `<div role="tabpanel" id="o-p${i}" aria-labelledby="o-t${i}"${i ? ' hidden' : ''}>${h}</div>`).join('')}</div>`;
  $('out').innerHTML = `<h2 class="sr" id="results-h" tabindex="-1">Results</h2><div class="summary">${summary}</div><ul class="results">${items}</ul>
    <p class="small"><span class="badge unverified sm">${icon('q')}Unverified — not sandbox-tested</span> Flags come from vendor docs. Also give each server a read-only credential.</p>${tabs}`;
  window.redInitTabs && window.redInitTabs($('out'));
  const st = $('ld-status');
  if (st) st.textContent = `${results.length} server${results.length === 1 ? '' : 's'} checked: ` + ORDER.filter(s => res.counts[s]).map(s => `${res.counts[s]} ${STATUS[s][0].toLowerCase()}`).join(', ') + '.';
}

async function run(focusResults = false) {
  const err = $('err');
  err.hidden = true;
  await rulesReady;
  try {
    if (!rules) throw new Error('Could not load the server rules. Reload the page and try again.');
    const text = $('cfg').value;
    if (!text.trim()) throw new Error('Paste an mcp.json first, or try a sample.');
    render(lockdown(text, rules));
    if (focusResults) $('results-h')?.focus();
  } catch (e) {
    err.innerHTML = `${icon('warn')}<span><strong>Error:</strong> ${esc(e.message)}</span>`; err.hidden = false;
  }
}

$('run').addEventListener('click', () => run(true));
$('cfg').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
const SAMPLES = { mixed: '/assets/sample-claude-mixed.mcp.json', cursor: '/assets/sample-cursor-jsonc.mcp.json' };
for (const b of document.querySelectorAll('[data-sample]')) b.addEventListener('click', async () => {
  try {
    const r = await fetch(SAMPLES[b.dataset.sample]);
    if (!r.ok) throw new Error(r.status);
    $('cfg').value = await r.text();
  } catch {
    const err = $('err');
    err.innerHTML = `${icon('warn')}<span><strong>Error:</strong> Could not load the sample.</span>`; err.hidden = false;
    return;
  }
  run(true);
});
