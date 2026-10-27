// Lock-down tool UI. All processing happens here, in the browser.
// The only fetches are same-origin static files (rules + samples).
import { lockdown } from './lockdown.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = {
  locked: ['✓ Locked to read-only', 'read'],
  already: ['✓ Already read-only', 'read'],
  readonly: ['✓ Read-only by design', 'read'],
  'no-readonly': ['No read-only mode', 'warn'],
  unknown: ['Unknown server', 'none'],
  deprecated: ['Deprecated — replace', 'stop'],
  disabled: ['Disabled', 'none']
};
const ORDER = ['deprecated', 'no-readonly', 'unknown', 'locked', 'already', 'readonly', 'disabled'];

let rules = null;
const rulesReady = fetch('/assets/rules.json').then(r => r.json()).then(j => { rules = j.rules; });

const code = (text, file) => `<div class="code"><div class="code-file">${esc(file)}</div><button class="copy" type="button" aria-label="Copy ${esc(file)}">Copy</button><pre><code>${esc(text)}</code></pre></div>`;

function render(res) {
  const results = [...res.results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const summary = ORDER.filter(s => res.counts[s]).map(s => `<span class="badge ${STATUS[s][1]} sm">${res.counts[s]} × ${STATUS[s][0]}</span>`).join('');
  const items = results.map(r => {
    const [label, cls] = STATUS[r.status];
    const tool = r.tool ? `<a href="/tools/${esc(r.tool.slug)}/">${esc(r.tool.name)}</a>` : '<span class="muted">not in directory</span>';
    const changes = r.ctx.changes.map(c => `<li class="chg">Changed: <code>${esc(c)}</code></li>`).join('');
    const warns = r.ctx.warnings.map(w => `<li class="${w.startsWith('Credential:') ? 'muted' : 'wrn'}">${esc(w)}</li>`).join('');
    return `<li data-status="${esc(r.status)}"><div class="rh"><code>${esc(r.name)}</code><span class="badge ${cls} sm">${label}</span><span class="small muted">${esc(r.transport)} · ${tool}</span></div>${changes || warns ? `<ul>${changes}${warns}</ul>` : ''}</li>`;
  }).join('');
  const deny = res.claudeSettings.permissions.deny;
  const tabsDef = [
    ['Locked mcp.json', code(res.outputText, 'mcp.json (same format you pasted)')],
    ['Codex config.toml', code(res.codexToml, '~/.codex/config.toml')],
    ['Claude Code deny list', deny.length ? code(JSON.stringify(res.claudeSettings, null, 2), '.claude/settings.json') + '<p class="small muted">Blocks every tool from servers we could not lock. Switch <code>deny</code> to <code>ask</code> if you want to approve calls one by one.</p>' : '<p class="muted">Nothing to deny — every server was locked or is read-only.</p>']
  ];
  for (const f of res.files) tabsDef.push([f.path, code(f.content, f.path) + '<p class="small muted">The locked config points to this file. Save it next to your config.</p>']);
  const tabs = `<div class="tabs" data-tabs><div role="tablist" aria-label="Output">${tabsDef.map(([l], i) => `<button role="tab" id="o-t${i}" aria-controls="o-p${i}" aria-selected="${i === 0}" tabindex="${i ? -1 : 0}">${esc(l)}</button>`).join('')}</div>${tabsDef.map(([, h], i) => `<div role="tabpanel" id="o-p${i}" aria-labelledby="o-t${i}"${i ? ' hidden' : ''}>${h}</div>`).join('')}</div>`;
  $('out').innerHTML = `<h2 class="sr">Results</h2><div class="summary">${summary}</div><ul class="results">${items}</ul>
    <p class="small"><span class="badge unverified sm">Unverified — not sandbox-tested</span> Flags come from vendor docs. Also give each server a read-only credential.</p>${tabs}`;
  window.redInitTabs && window.redInitTabs($('out'));
}

async function run() {
  const err = $('err');
  err.hidden = true;
  await rulesReady;
  try {
    const text = $('cfg').value;
    if (!text.trim()) throw new Error('Paste an mcp.json first, or try a sample.');
    render(lockdown(text, rules));
  } catch (e) {
    err.textContent = e.message; err.hidden = false;
  }
}

$('run').addEventListener('click', run);
$('cfg').addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
const SAMPLES = { mixed: '/assets/sample-claude-mixed.mcp.json', cursor: '/assets/sample-cursor-jsonc.mcp.json' };
for (const b of document.querySelectorAll('[data-sample]')) b.addEventListener('click', async () => {
  $('cfg').value = await (await fetch(SAMPLES[b.dataset.sample])).text();
  run();
});
