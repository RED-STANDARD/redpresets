import { esc, md, join, ext, fmtDate } from './html.mjs';
import { highlight } from './assets/highlight.js';

export const icon = n => `<span class="i i-${n}" aria-hidden="true"></span>`;

export const CLASS = {
  read: { label: 'Read-only', icon: 'lock', cls: 'read', desc: 'Documented as read-only: every tool the vendor lists only reads. Not yet confirmed in our sandbox.' },
  write: { label: 'Can write', icon: 'pen', cls: 'write', desc: 'Can create or change things, but not delete.' },
  destructive: { label: 'Can delete', icon: 'warn', cls: 'destructive', desc: 'Can delete, destroy, or run arbitrary commands.' },
  unknown: { label: 'Unknown', icon: 'q', cls: 'none', desc: 'We have not found a source for what it can do. Treat it as able to write.' }
};
export const FLAG = {
  exec: { label: 'exec', desc: 'Can run commands (e.g. exec into a pod or run a CLI).' },
  secrets: { label: 'secrets', desc: 'Can read secrets or sensitive data like logs.' },
  egress: { label: 'egress', desc: 'Sends data to a third-party service.' },
  hosted: { label: 'hosted', desc: 'Vendor-hosted endpoint; you cannot inspect the server code.' }
};
export const STATUS = {
  active: null,
  stale: { label: 'Stale', cls: 'info', icon: 'clock' },
  renamed: { label: 'Renamed', cls: 'info', icon: 'info' },
  deprecated: { label: 'Deprecated', cls: 'stop', icon: 'no' },
  archived: { label: 'Archived', cls: 'stop', icon: 'no' }
};

export function classBadge(c, { small = false } = {}) {
  if (!c) return `<span class="badge noro${small ? ' sm' : ''}" title="No known read-only mode: a read-only credential is your only control">${icon('no')}No read-only mode</span>`;
  const k = CLASS[c];
  return `<span class="badge ${k.cls}${small ? ' sm' : ''}" title="${esc(k.desc)} Provisional label.">${icon(k.icon)}${k.label}</span>`;
}
export const flagChips = flags => join(flags || [], f => `<span class="chip" title="${esc(FLAG[f]?.desc || f)}">${esc(FLAG[f]?.label || f)}</span>`);
export const statusBadge = s => STATUS[s] ? `<span class="badge ${STATUS[s].cls} sm">${icon(STATUS[s].icon)}${STATUS[s].label}</span>` : '';
export const unverified = (extra = '') => `<span class="badge unverified sm" title="Not yet tested in our sandbox">${icon('q')}From docs, not tested yet${extra}</span>`;

/** read: preset makes it read-only · nopreset: has a read-only mode, no preset yet · none: no read-only mode */
export function presetState(t) {
  if (t.labels.preset_class === 'read' && t.base_config) return 'read';
  if (['by-design', 'default'].includes(t.readonly?.mode) && t.labels.default_class === 'read') return 'nopreset';
  return 'none';
}

export function classPath(t) {
  const d = t.labels.default_class, st = presetState(t);
  const def = classBadge(d, { small: true });
  if (t.status === 'deprecated' || t.status === 'archived') return def;
  if (st !== 'none' && d === 'read') return `${def}<span class="muted xs note-after">already, nothing to change</span>`;
  if (st === 'read') return `${def}<span class="arrow" aria-hidden="true">→</span><span class="sr">with our preset:</span>${classBadge('read', { small: true })}`;
  return `${def}<span class="muted xs note-after">no read-only mode</span>`;
}

/** Everything a user might type: name, slug, vendor, repo, packages/images, labels, flags. */
export function searchText(t, cats) {
  const b = t.base_config || {};
  const words = [t.name, t.slug, t.vendor?.name, t.summary, t.source?.repo, t.source?.url, t.hosted?.url, b.command, ...(b.args || []).filter(a => !/^-/.test(a)), b.url,
    ...t.categories.map(c => cats.find(x => x.slug === c)?.name || c),
    CLASS[t.labels.default_class]?.label, t.labels.default_class, t.labels.preset_class === 'read' ? 'read-only preset' : '',
    presetState(t) === 'none' ? 'no read-only mode' : '', ...(t.labels.flags || []), t.vendor?.official ? 'official' : '', t.status !== 'active' ? t.status : '',
    ...new Set(JSON.stringify(t).match(/CVE-\d{4}-\d{4,}/g) || []),
    ...(t.lockdown?.actions || []).flatMap(a => [a.arg, a.flag, a.header, ...(a.env ? Object.keys(a.env) : [])].filter(x => typeof x === 'string'))];
  return words.filter(Boolean).join(' ').toLowerCase();
}

export function toolRow(t, cats, { showCat = true } = {}) {
  const catNames = t.categories.map(c => cats.find(x => x.slug === c)?.short || c).join(', ');
  return `<tr ${toolAttrs(t, cats)}>
  <td><a href="/tools/${t.slug}/" class="tname">${esc(t.name)}</a>${t.vendor.official ? '<span class="official" title="Published by the vendor">official</span>' : ''} ${statusBadge(t.status)}<div class="muted small">${esc(t.vendor.name)}</div></td>
  ${showCat ? `<td class="hide-sm cat">${esc(catNames)}</td>` : ''}
  <td class="cls">${classPath(t)}</td>
  <td class="hide-sm">${flagChips(t.labels.flags)}</td>
</tr>`;
}

export function toolTable(tools, cats, id = 'tools', { showCat = true } = {}) {
  return `<div class="table-wrap"><table class="tools" id="${id}">
<thead><tr><th data-sort="name">Tool</th>${showCat ? '<th class="hide-sm" data-sort="cat">Category</th>' : ''}<th data-sort="risk" data-sort-first="desc" title="Riskiest first: no read-only preset, then can delete, unknown, can write, read">Default / Preset</th><th class="hide-sm">Flags</th></tr></thead>
<tbody>${join(tools, t => toolRow(t, cats, { showCat }))}</tbody></table></div>`;
}

export function toolCard(t) {
  return `<a class="card tool-card" href="/tools/${t.slug}/">
  <div class="card-head"><strong>${esc(t.name)}</strong> ${statusBadge(t.status)}</div>
  <p class="muted small">${md(t.summary)}</p>
  <div class="card-foot">${classPath(t)}</div>
</a>`;
}

/** Data attributes the home filter and sort read (shared by table rows and home cards). */
function toolAttrs(t, cats) {
  const catNames = t.categories.map(c => cats.find(x => x.slug === c)?.short || c).join(', ');
  const risk = (presetState(t) === 'read' ? 0 : 10) + ({ read: 0, write: 2, unknown: 3, destructive: 4 }[t.labels.default_class] ?? 3);
  return `data-name="${esc(searchText(t, cats))}" data-sort-name="${esc(t.name.toLowerCase())}" data-sort-cat="${esc(catNames.toLowerCase())}" data-sort-risk="${risk}" data-preset="${presetState(t)}" data-default="${t.labels.default_class}" data-flags="${esc((t.labels.flags || []).join(' '))}" data-cat="${t.categories.join(' ')}"`;
}

/** Home card: name, one-line summary, category, and "By default → With our preset" labels. */
export function toolTile(t, cats) {
  const catNames = t.categories.map(c => cats.find(x => x.slug === c)?.short || c).join(', ');
  const d = t.labels.default_class, st = presetState(t);
  let after;
  if (st === 'read' && d === 'read') after = `<span class="muted xs note-after">already, nothing to change</span>`;
  else if (st === 'read') after = `<span class="arrow" aria-hidden="true">→</span><span class="sr">with our preset:</span>${classBadge('read', { small: true })}`;
  else if (st === 'nopreset') after = `<span class="muted xs note-after">already, nothing to change</span>`;
  else after = `<span class="arrow" aria-hidden="true">→</span><span class="sr">safest setup:</span>${classBadge(null, { small: true })}`;
  return `<li class="tile" ${toolAttrs(t, cats)}>
  <a class="tile-link" href="/tools/${t.slug}/">
    <span class="tile-head"><span class="tile-name">${esc(t.name)}</span>${statusBadge(t.status)}</span>
    <span class="tile-desc">${md(t.summary)}</span>
  </a>
  <span class="tile-foot">
    <span class="tile-risk"><span class="sr">By default: </span>${classBadge(d, { small: true })}${after}</span>
    <span class="tile-meta muted xs">${esc(catNames)}${t.vendor.official ? ' · <span title="Published by the vendor">official</span>' : ''}</span>
  </span>
</li>`;
}

export function toolGrid(tools, cats) {
  return `<ul class="tiles" data-tool-list>${join(tools, t => toolTile(t, cats))}</ul>`;
}

export function sourcesList(sources) {
  return `<ul class="sources">${join(sources, s => `<li>${ext(s.url, esc(s.label || s.claim))}<span class="muted small"> · ${s.claim && s.label ? esc(s.claim) + ' · ' : ''}checked ${fmtDate(s.checked)}</span></li>`)}</ul>`;
}

export function codeBlock(code, { lang = '', file = '', base = null, collapse = 40 } = {}) {
  const n = String(code).split('\n').length;
  const pre = `<pre><code${lang ? ` class="lang-${lang}"` : ''}>${highlight(code, { base })}</code></pre>`;
  const body = n > collapse ? `<details class="code-more"><summary>Show all ${n} lines</summary>${pre}</details>` : pre;
  return `<div class="code${base != null ? ' diff' : ''}">${file ? `<div class="code-file">${esc(file)}</div>` : ''}<button class="copy" type="button" aria-label="Copy ${esc(file || 'code')}">Copy</button>${body}</div>`;
}

// Without JS every panel is visible under its own heading; site.js turns them into tabs.
export function tabs(id, items) {
  return `<div class="tabs" data-tabs>
  <div role="tablist" aria-label="Agent">${join(items, (it, i) => `<button role="tab" id="${id}-t${i}" aria-controls="${id}-p${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(it.label)}</button>`)}</div>
  ${items.map((it, i) => `<div role="tabpanel" id="${id}-p${i}" aria-labelledby="${id}-t${i}"><h3 class="tab-h">${esc(it.label)}</h3>${it.html}</div>`).join('')}
</div>`;
}
