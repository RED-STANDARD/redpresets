import { esc, md, join, ext, fmtDate } from './html.mjs';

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
  stale: { label: 'Stale', cls: 'warn', icon: 'info' },
  renamed: { label: 'Renamed', cls: 'info', icon: 'info' },
  deprecated: { label: 'Deprecated', cls: 'stop', icon: 'no' },
  archived: { label: 'Archived', cls: 'stop', icon: 'no' }
};

export function classBadge(c, { provisional = true, small = false } = {}) {
  if (!c) return `<span class="badge none${small ? ' sm' : ''}" title="No known read-only mode">${icon('no')}No read-only mode</span>`;
  const k = CLASS[c];
  return `<span class="badge ${k.cls}${small ? ' sm' : ''}" title="${esc(k.desc)}${provisional ? ' (provisional label)' : ''}">${icon(k.icon)}${k.label}${provisional ? '<sup title="Provisional label">*</sup>' : ''}</span>`;
}
export const flagChips = flags => join(flags || [], f => `<span class="chip" title="${esc(FLAG[f]?.desc || f)}">${esc(FLAG[f]?.label || f)}</span>`);
export const statusBadge = s => STATUS[s] ? `<span class="badge ${STATUS[s].cls} sm">${icon(STATUS[s].icon)}${STATUS[s].label}</span>` : '';
export const unverified = (extra = '') => `<span class="badge unverified sm" title="Not yet tested in our sandbox">${icon('q')}Unverified — not sandbox-tested${extra}</span>`;

export function classPath(t) {
  const d = t.labels.default_class, p = t.labels.preset_class;
  if (t.status === 'deprecated' || t.status === 'archived') return `${classBadge(d, { small: true })}`;
  return `${classBadge(d, { small: true })}<span class="arrow" aria-hidden="true">→</span><span class="sr">with our preset:</span>${classBadge(p, { small: true })}`;
}

export function toolRow(t, cats) {
  const catNames = t.categories.map(c => cats.find(x => x.slug === c)?.short || c).join(', ');
  return `<tr data-name="${esc((t.name + ' ' + t.vendor.name + ' ' + t.summary).toLowerCase())}" data-preset="${t.labels.preset_class || 'none'}" data-default="${t.labels.default_class}" data-cat="${t.categories.join(' ')}">
  <td><a href="/tools/${t.slug}/" class="tname">${esc(t.name)}</a>${t.vendor.official ? '<span class="official" title="Published by the vendor">official</span>' : ''} ${statusBadge(t.status)}<div class="muted small">${esc(t.vendor.name)}</div></td>
  <td class="hide-sm">${esc(catNames)}</td>
  <td>${classPath(t)}</td>
  <td class="hide-sm">${flagChips(t.labels.flags)}</td>
</tr>`;
}

export function toolTable(tools, cats, id = 'tools') {
  return `<div class="table-wrap"><table class="tools" id="${id}">
<thead><tr><th>Tool</th><th class="hide-sm">Category</th><th>Default → with preset</th><th class="hide-sm">Flags</th></tr></thead>
<tbody>${join(tools, t => toolRow(t, cats))}</tbody></table></div>`;
}

export function toolCard(t) {
  return `<a class="card tool-card" href="/tools/${t.slug}/">
  <div class="card-head"><strong>${esc(t.name)}</strong> ${statusBadge(t.status)}</div>
  <p class="muted small">${esc(t.summary)}</p>
  <div class="card-foot">${classPath(t)}</div>
</a>`;
}

export function sourcesList(sources) {
  return `<ul class="sources">${join(sources, s => `<li>${ext(s.url, esc(s.label || s.claim))}<span class="muted small"> — ${s.claim && s.label ? esc(s.claim) + ' · ' : ''}checked ${fmtDate(s.checked)}</span></li>`)}</ul>`;
}

export function codeBlock(code, { lang = '', file = '' } = {}) {
  return `<div class="code">${file ? `<div class="code-file">${esc(file)}</div>` : ''}<button class="copy" type="button" aria-label="Copy ${esc(file || 'code')}">Copy</button><pre><code${lang ? ` class="lang-${lang}"` : ''}>${esc(code)}</code></pre></div>`;
}

export function tabs(id, items) {
  return `<div class="tabs" data-tabs>
  <div role="tablist" aria-label="Agent">${join(items, (it, i) => `<button role="tab" id="${id}-t${i}" aria-controls="${id}-p${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${esc(it.label)}</button>`)}</div>
  ${items.map((it, i) => `<div role="tabpanel" id="${id}-p${i}" aria-labelledby="${id}-t${i}"${i ? ' hidden' : ''}>${it.html}</div>`).join('')}
</div>`;
}

export function newsletterForm(id = 'nl') {
  return `<form class="newsletter" data-placeholder-form action="#" method="post" novalidate>
  <label for="${id}-email">Email</label>
  <div class="nl-row"><input id="${id}-email" name="email" type="email" autocomplete="email" placeholder="you@company.com" required><button type="submit" class="btn">Subscribe</button></div>
  <p class="small muted" data-form-msg role="status">Not live yet — signup isn't connected to a mailing list, so nothing you type here is sent or stored.</p>
</form>`;
}
