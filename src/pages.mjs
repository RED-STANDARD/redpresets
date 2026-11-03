import { esc, md, plain, join, ext, fmtDate, num } from './html.mjs';
import { codeTokens } from './assets/highlight.js';
import { CLASS, FLAG, icon, classBadge, flagChips, statusBadge, unverified, classPath, toolTable, toolCard, sourcesList, codeBlock, tabs, presetState } from './components.mjs';

export const CORRECTIONS = 'corrections@redpresets.dev';
export const SECURITY = 'security@redpresets.dev';
const publisher = site => ({ '@type': 'Organization', name: ownerOf(site).legal });
export const HELLO = 'hello@redpresets.dev';
// Whether these addresses deliver yet is one config value (site.launch.email_live), checked by
// `LAUNCH=1 npm run validate`. The links themselves never carry placeholder text.
export const correctionLink = (subject = 'Correction') => `<a class="more" href="mailto:${CORRECTIONS}?subject=${encodeURIComponent(subject)}">Suggest a correction</a>`;
const clip = (s, n) => s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n - 1)).replace(/[,.;:—-]+$/, '') + '…';
function withPresetCell(t) {
  const st = presetState(t);
  if (st === 'read' && t.labels.default_class === 'read') return `<div><span class="kicker">With our preset</span><span class="muted small">Same: read-only is built in</span></div>`;
  if (st === 'read') return `<div class="arrow big" aria-hidden="true">→</div><div><span class="kicker">With our preset</span>${classBadge('read')}</div>`;
  if (st === 'nopreset') return `<div><span class="kicker">With our preset</span><span class="muted small">No preset yet</span></div>`;
  // No read-only mode: there is nothing a preset can switch on, so say what does protect you.
  return `<div><span class="kicker">Safest setup</span>${classBadge(null)} <span class="muted small">Use a read-only credential</span></div>`;
}
const isDead = t => t.status === 'deprecated' || t.status === 'archived';
const crumbs = (site, items) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: site.url + path }))
});
const crumbNav = items => `<nav class="crumbs" aria-label="Breadcrumb">${items.map(([n, p], i) => i === items.length - 1 ? `<span aria-current="page">${esc(n)}</span>` : `<a href="${p}">${esc(n)}</a>`).join(' <span aria-hidden="true">/</span> ')}</nav>`;

const LAYER_LABEL = { credential: 'Credential layer', 'server-flag': 'Server flag layer', environment: 'Environment separation', 'agent-rules': 'Agent rules layer' };
const INC_STATUS = {
  'confirmed-by-operator': ['Confirmed by the affected team', 'fact'],
  'confirmed-by-vendor': ['Confirmed by the vendor', 'fact'],
  disputed: ['Disputed', 'warn'],
  advisory: ['Security advisory', 'info']
};

// ---------------- Home ----------------
export function home(d) {
  const { site, tools, categories, incidents } = d;
  const live = tools.filter(t => !isDead(t));
  const withPreset = live.filter(t => presetState(t) === 'read').length;
  const noRo = live.filter(t => presetState(t) === 'none').length;
  const count = f => live.filter(f).length;
  const chips = [
    ['all', 'All', live.length],
    ['preset:read', 'Read-only preset', withPreset],
    ['preset:none', 'No read-only mode', noRo],
    ['default:destructive', 'Can delete', count(t => t.labels.default_class === 'destructive')],
    ['flag:exec', 'Has exec', count(t => t.labels.flags.includes('exec'))],
    ['flag:secrets', 'Reads secrets', count(t => t.labels.flags.includes('secrets'))],
    ['flag:hosted', 'Hosted', count(t => t.labels.flags.includes('hosted'))]
  ];
  const gf = tools.find(t => t.slug === 'mcp-grafana');
  const cve = d.incidents.filter(i => /^cve-\d{4}-\d+/.test(i.slug)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const cveT = cve && tools.find(t => t.slug === cve.related_tools?.[0]);
  const cveTool = cveT ? cveT.name : (cve?.title.match(/in (\S+)/)?.[1] || 'one server');
  const cveMv = cveT?.lockdown?.min_version;
  const cveFixed = cveMv?.reason?.includes(cve?.slug.match(/cve-\d{4}-\d+/i)?.[0].toUpperCase()) ? cveMv.cve_fixed_in || cveMv.version : '';
  const body = `
<section class="hero">
  <div class="wrap hero-grid">
  <div>
    ${cve ? `<a class="hero-alert" href="/incidents/#${cve.slug}"><span class="new">New</span><span>${esc(cve.slug.match(/cve-\d{4}-\d+/i)[0].toUpperCase())}: read-only bypass in ${esc(cveTool)}${cveFixed ? `, fixed in ${esc(cveFixed)}` : ''}</span><span class="more" aria-hidden="true">→</span></a>` : ''}
    <p class="eyebrow">${icon('lock')} ${live.length} DevOps MCP servers · ${withPreset} with a read-only preset</p>
    <h1>Let your AI agent look at prod.<br><span class="accent">Not change it.</span></h1>
    <p class="lead">Read-only setups for Claude Code, Codex and Cursor. Every server is labeled read, write or destructive, with the exact flag that turns on its read-only mode, where one exists.</p>
    <div class="hero-search" role="search" data-hero-search hidden>
      <label class="sr" for="hq">Search the ${live.length} tools</label>
      <input id="hq" type="search" placeholder="Search tools, flags, CVEs" autocomplete="off" enterkeyhint="search">
      <button type="button" class="btn ghost sm">Search</button>
    </div>
    <div class="cta-row">
      <a class="btn" href="/lockdown/">${icon('lock')}Lock down my config</a>
    </div>
  </div>
  <figure class="hero-demo">
    <div class="demo-head"><span class="demo-file">.mcp.json · grafana</span><span class="demo-path">${classBadge(gf?.labels.default_class || 'write', { small: true })}<span class="arrow" aria-hidden="true">→</span><span class="sr">with our preset:</span>${classBadge('read', { small: true })}</span></div>
<pre><code>"args": [
  "run", "--rm", "-i", "-e", …,
  "grafana/mcp-grafana",
<ins><span class="sr">Added: </span>  "--disable-write",
</ins>  "-t", "stdio"
]</code></pre>
    <figcaption><a href="/tools/mcp-grafana/">See the Grafana preset</a> for Claude Code, Codex and Cursor.</figcaption>
  </figure>
  </div>
</section>

<section class="wrap layers" aria-labelledby="layers-h">
  <h2 id="layers-h">Read-only takes three layers</h2>
  <ol class="layer-list">
    <li><span class="n">1</span><div><strong>Credential: the real boundary.</strong> Give the agent a read-only role or token (Kubernetes <code>view</code>, AWS ViewOnlyAccess, a read-only PAT). It's the only layer that holds when the others fail.</div></li>
    <li><span class="n">2</span><div><strong>Server flag: what our presets set.</strong> The server's own read-only mode, like <code>--read-only</code> or <code>--disable-write</code>. Flags can have bugs.</div></li>
    <li><span class="n">3</span><div><strong>Agent rules: a speed bump.</strong> Deny or prompt for write tools in Claude Code, Codex or Cursor. Helpful, but not a boundary (<a href="https://cursor.com/docs/reference/permissions" rel="noopener">Cursor's docs say so too</a>).</div></li>
  </ol>
</section>

<section class="wrap" aria-labelledby="cat-h">
  <h2 id="cat-h">By category</h2>
  <div class="grid cats">
  ${join(categories, c => {
    const n = live.filter(t => t.categories.includes(c.slug)).length;
    return `<a class="card" href="/category/${c.slug}/"><div class="card-head"><strong>${esc(c.name)}</strong><span class="count">${n}</span></div><p class="muted small">${esc(c.blurb)}</p></a>`;
  })}
  </div>
</section>

<section class="wrap" id="tools" aria-labelledby="tools-h">
  <div class="section-head">
    <h2 id="tools-h">All tools</h2>
    <p class="muted small">Labels checked ${fmtDate(site.data_checked)} · stars ${fmtDate(site.stats_fetched)} · ${noRo} have no known read-only mode: for those, the credential is your only control.</p>
  </div>
  <div class="filters" role="search">
    <label class="sr" for="q">Search tools by name, vendor, package, label or flag</label>
    <input id="q" type="search" placeholder="Filter ${live.length} tools" data-filter-input autocomplete="off">
    <div class="chips-row" role="group" aria-label="Filter">
      ${chips.map(([k, l, n], i) => `<button type="button" class="fchip${i ? '' : ' on'}" data-filter="${k}" aria-pressed="${!i}">${esc(l)} <span class="n">${n}</span></button>`).join('')}
    </div>
  </div>
  <p class="filter-count" data-filter-count aria-live="polite">${live.length} tools shown</p>
  ${toolTable(live, categories)}
  <div class="empty-state" data-filter-empty hidden><p>No tools match <strong data-filter-q></strong>.</p><p class="small"><button type="button" class="linkish" data-filter-clear>Clear search</button> · <a href="/deprecated/">Check the deprecated list</a> · <a href="mailto:${CORRECTIONS}?subject=${encodeURIComponent('Suggest a server')}">Suggest a server</a></p></div>
  <p class="small muted">Labels are provisional: from vendor docs, not sandbox-tested yet. Stars and releases come from GitHub.</p>
</section>

<section class="wrap split home-row">
  <div class="card soft">
    <h2>Incidents, and what would have stopped them</h2>
    <p class="muted">${incidents.length} real cases with sources: agents that deleted databases, and a read-only mode that wasn't. Each one is mapped to the layer that would have blocked it.</p>
    <ul class="plain-list">${join(incidents.slice(0, 5), i => `<li><a href="/incidents/#${i.slug}">${esc(i.title)}</a></li>`)}</ul>
    <a class="more" href="/incidents/">All incidents →</a>
  </div>
  <div class="stack">
  <div class="card soft">
    <h2>Don't install these</h2>
    <p class="muted">${tools.filter(isDead).length} MCP servers that are archived or deprecated by their own maintainers, with what to use instead.</p>
    <a class="more" href="/deprecated/">Deprecated list →</a>
  </div>
  <div class="card soft">
    <h2>Spotted a wrong label?</h2>
    <p class="muted">Vendors change flags between releases. If a label or preset is out of date, tell us and we'll fix it and note the date.</p>
    ${correctionLink()}
  </div>
  </div>
</section>`;
  return {
    path: '/', title: `${site.name}: read-only MCP presets for DevOps`, description: site.description, body,
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'WebSite', name: site.name, url: site.url + '/', description: site.description, publisher: publisher(site) },
      { '@context': 'https://schema.org', '@type': 'ItemList', name: 'DevOps MCP servers', numberOfItems: live.length, itemListElement: live.map((t, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site.url}/tools/${t.slug}/`, name: t.name })) }
    ],
  };
}

// ---------------- Tool ----------------
export function toolPage(d, t, preset) {
  const { site, categories, incidents, tools } = d;
  const cat = categories.find(c => c.slug === t.categories[0]);
  const rel = incidents.filter(i => i.related_tools.includes(t.slug));
  const st = t.stats;
  const dead = isDead(t);
  // Hand-picked per tool when set (data `alternatives`, [] = none fit); otherwise read-only tools with the same primary category.
  const alt = dead ? null : t.alternatives
    ? t.alternatives.map(s => tools.find(x => x.slug === s)).filter(x => x && !isDead(x) && presetState(x) === 'read')
    : tools.filter(x => x.slug !== t.slug && !isDead(x) && x.categories[0] === t.categories[0] && presetState(x) === 'read').slice(0, 3);

  let presetHtml;
  if (dead) {
    presetHtml = `<div class="callout stop"><strong>Don't install this.</strong> It's ${t.status}. ${t.superseded_by ? `Use ${t.superseded_by.url.startsWith('/') ? `<a href="${t.superseded_by.url}">${esc(t.superseded_by.label)}</a>` : ext(t.superseded_by.url, esc(t.superseded_by.label))} instead.` : ''}</div>`;
  } else if (!preset) {
    presetHtml = presetState(t) === 'nopreset'
      ? `<div class="callout note"><strong>No preset yet.</strong> The docs say this server only reads by default, but we haven't confirmed an install command to build a preset from. Start with the credential layer below.</div>`
      : `<div class="callout warn"><strong>No preset yet.</strong> We haven't confirmed an install command for this server. Start with the credential layer below: it's your only control here.</div>`;
  } else {
    // A fixed-version pin already in the install command is the real CVE fix, so it leads the list.
    const mv = t.lockdown?.min_version;
    const pinned = mv && (t.base_config.args || []).map(a => a.startsWith(mv.package + '@') ? a.slice(mv.package.length + 1) : null).find(Boolean);
    const cveId = mv && mv.reason.match(/CVE-\d{4}-\d+/)?.[0];
    const eco = { npx: 'npm', npm: 'npm', pnpm: 'npm', bunx: 'npm', uvx: 'pypi', pipx: 'pypi', docker: 'oci' }[t.base_config.command];
    const floor = mv && ((eco && mv.versions?.[eco]) || mv.version);
    const pin = pinned
      ? `<li>Pins <code>@${esc(pinned)}</code>: ${cveId ? (mv.cve_fixed_in && mv.cve_fixed_in !== mv.version ? `${esc(cveId)} is fixed in ${esc(mv.cve_fixed_in)}, and later read-only fixes need ${esc(floor)} or later` : `${esc(cveId)} is fixed in ${esc(mv.version)}`) : (floor !== mv.version ? `the ${esc(eco)} package needs ${esc(floor)} or later to start a release with the switch` : `the read-only switch needs ${esc(floor)} or later`)}${/^\^\d+$/.test(pinned) && cveId ? `, and ${esc(pinned.slice(1))}.x is the current line` : ''}.</li>` : '';
    const changes = preset.changes.length || pin ? `<div class="keyflag"><span class="kicker">What the preset changes</span><ul>${pin}${preset.changes.map(c => { const m = /^(Added header|Added|Set|Removed|Replaced) (.+)$/.exec(c); return `<li>${m ? `${esc(m[1])} <code${m[2].length <= 28 ? ' class="flag"' : ''}>${esc(m[2])}</code>` : `<code>${esc(c)}</code>`}</li>`; }).join('')}</ul></div>` : '';
    const warns = preset.warnings.length ? `<ul class="warn-list">${join(preset.warnings, w => `<li>${md(codeTokens(w))}</li>`)}</ul>` : '';
    const extra = join(preset.files, f => codeBlock(f.content, { file: f.path, lang: 'toml' }));
    const absNote = preset.needsAbsolutePath ? `<p class="small muted">Replace <code>/absolute/path/to/</code> with the folder where you saved the file. Codex and Claude Code don't expand <code>\${workspaceFolder}</code>.</p>` : '';
    const head = preset.applied
      ? `<div class="preset-status">${classBadge('read', { small: true })}<span class="small muted">Read-only ${preset.files.length ? 'setting' : 'switch'} from the ${t.vendor.official ? "vendor's" : "project's"} docs. Not sandbox-tested yet.</span></div>`
      : preset.locked
        ? `<div class="preset-status">${classBadge('read', { small: true })}<span class="small muted">The docs say it only reads, so there's no flag to add. Not sandbox-tested yet.</span></div>`
        : `<div class="callout warn"><strong>No read-only switch.</strong> This config is the vendor default plus an approval prompt on every tool. It is <em>not</em> read-only. The credential is what protects you.</div>`;
    const claudeExtra = preset.claudeSettings
      ? codeBlock(preset.claudeSettings, { file: '.claude/settings.json', lang: 'json' }) + `<p class="small muted"><code>ask</code> makes Claude Code prompt before every tool from this server.</p>`
      : `<p class="small muted">Optional third layer: add <code>"deny": ["mcp__${esc(preset.key)}__&lt;write tool&gt;"]</code> under <code>permissions</code> in <code>.claude/settings.json</code>.</p>`;
    presetHtml = `${head}${changes}${warns}
    ${tabs('preset', [
      { label: 'Claude Code', html: codeBlock(preset.claude, { file: '.mcp.json', lang: 'json', base: preset.claudeBase }) + claudeExtra + extra + absNote },
      { label: 'Codex', html: codeBlock(preset.codex, { file: '~/.codex/config.toml', lang: 'toml', base: preset.codexBase }) + `<p class="small muted"><code>default_tools_approval_mode = "${preset.applied ? 'writes' : 'prompt'}"</code> ${preset.applied ? 'asks before any tool the server does not mark read-only.' : 'asks before every tool call.'}</p>` + extra + absNote },
      { label: 'Cursor', html: codeBlock(preset.cursor, { file: '.cursor/mcp.json', lang: 'json', base: preset.cursorBase }) + `<p class="small muted">Don't add write tools to <code>mcpAllowlist</code> in <code>.cursor/permissions.json</code>. Leave them on approval. ${ext('https://cursor.com/docs/reference/permissions', "Cursor's docs")} say the allowlist is not a security boundary.</p>` + extra }
    ])}
    ${[[preset.claude, preset.claudeBase], [preset.codex, preset.codexBase], [preset.cursor, preset.cursorBase]].some(([a, b]) => b != null && a.trim() !== b.trim())
      ? `<p class="small muted">Lines marked <strong>+</strong> are what we added to the vendor's install command. Struck-through lines marked <strong>−</strong> are what they replaced; Copy leaves those out.</p>` : ''}`;
  }

  const facts = [
    ['Vendor', `${esc(t.vendor.name)}${t.vendor.official ? ' <span class="official">official</span>' : ''}`],
    ['Source', t.source.repo ? ext(t.source.url, esc(t.source.repo)) : ext(t.source.url, 'Vendor docs')],
    t.hosted.is_hosted ? ['Hosted endpoint', `<code>${esc(t.hosted.url)}</code>`] : null,
    ['License', esc(t.source.license || '—')],
    st ? ['GitHub stars', num(st.stars)] : null,
    st ? ['Latest release', st.latest_release ? `${esc(st.latest_release)} <span class="muted">(${fmtDate(st.release_date)})</span>` : '—'] : null,
    st ? ['Last push', fmtDate(st.last_push)] : null,
    ['Status', t.status === 'active' ? 'Active' : statusBadge(t.status)],
    ['Last checked', fmtDate(t.last_checked)]
  ].filter(Boolean);

  const body = `
<div class="wrap narrow">
  ${crumbNav([['Home', '/'], [cat.name, `/category/${cat.slug}/`], [t.name, `/tools/${t.slug}/`]])}
  <header class="page-head">
    <h1>${esc(t.name)} ${statusBadge(t.status)}</h1>
    <p class="lead">${esc(t.summary)}</p>
    <div class="label-row">
      <div><span class="kicker">By default</span>${classBadge(t.labels.default_class)}</div>
      ${dead ? '' : withPresetCell(t)}
      ${t.labels.flags.length ? `<div><span class="kicker">Flags</span>${flagChips(t.labels.flags)}</div>` : ''}
    </div>
    ${t.labels.note ? `<p class="small"><strong>Note:</strong> ${md(t.labels.note)}</p>` : ''}
    <p class="small muted">Labels are provisional (from ${t.labels.basis === 'readme' ? 'the project README/docs' : t.labels.basis === 'vendor-docs' ? 'vendor docs' : 'search results only'}, checked ${fmtDate(t.last_checked)}). ${t.tested.status === 'unverified' ? 'Not yet tested in our sandbox.' : ''}</p>
  </header>

  ${join(rel.filter(i => /^cve-/.test(i.slug)), i => `<aside class="callout advisory" aria-label="Security advisory"><span class="kicker">Security advisory</span><p><strong>${esc(i.title)}</strong>. ${esc(i.what)}</p><p class="small"><a href="/incidents/#${i.slug}">Read the advisory and what to do</a></p></aside>`)}

  ${dead ? '' : `<section aria-labelledby="ro-h">
    <h2 id="ro-h">Read-only switch</h2>
    <p>${md(t.readonly.summary)}</p>
  </section>`}

  <section aria-labelledby="preset-h">
    <h2 id="preset-h">Preset</h2>
    ${presetHtml}
  </section>

  <section aria-labelledby="cred-h">
    <h2 id="cred-h">Credential layer</h2>
    <p>${md(t.credential_layer)}</p>
  </section>

  ${t.gotchas.length ? `<section aria-labelledby="gotcha-h"><h2 id="gotcha-h">Gotchas</h2><ul>${join(t.gotchas, g => `<li>${md(g)}</li>`)}</ul></section>` : ''}

  ${rel.length ? `<section aria-labelledby="inc-h"><h2 id="inc-h">Related incidents</h2><ul>${join(rel, i => `<li><a href="/incidents/#${i.slug}">${esc(i.title)}</a></li>`)}</ul></section>` : ''}

  <section aria-labelledby="facts-h">
    <h2 id="facts-h">Facts</h2>
    <dl class="facts">${join(facts, ([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
  </section>

  <section aria-labelledby="src-h">
    <h2 id="src-h">Sources</h2>
    ${sourcesList(t.sources)}
    <p class="small muted">Spotted something wrong? Labels change when vendors change. ${correctionLink(`Correction: ${t.name}`)}</p>
  </section>

  ${alt && alt.length ? `<section aria-labelledby="alt-h"><h2 id="alt-h">Read-only alternatives in ${esc(cat.short)}</h2><div class="grid">${join(alt, toolCard)}</div></section>` : ''}
</div>`;
  return {
    path: `/tools/${t.slug}/`, title: t.name.length > 33 ? `${t.name} preset` : `${t.name} read-only preset`, og: `/og/${t.slug}.png`, ogAlt: `${t.name}: ${CLASS[t.labels.default_class].label} by default${presetState(t) === 'read' && t.labels.default_class !== 'read' ? ', read-only with our preset' : ''}`,
    description: clip(`${t.name}: ${CLASS[t.labels.default_class].label.toLowerCase()} by default. ${plain(t.readonly.summary)}`, 155),
    body,
    jsonld: [
      crumbs(site, [['Home', '/'], [cat.name, `/category/${cat.slug}/`], [t.name, `/tools/${t.slug}/`]]),
      { '@context': 'https://schema.org', '@type': 'TechArticle', headline: `${t.name}: read-only setup`, description: plain(t.summary), url: `${site.url}/tools/${t.slug}/`, dateModified: t.last_checked, publisher: publisher(site), about: { '@type': 'SoftwareApplication', name: t.name, applicationCategory: 'DeveloperApplication', url: t.source.url } }
    ],
  };
}

// ---------------- Category ----------------
export function categoryPage(d, c) {
  const { site, tools, categories } = d;
  const list = tools.filter(t => t.categories.includes(c.slug) && !isDead(t));
  const dead = tools.filter(t => t.categories.includes(c.slug) && isDead(t));
  const body = `
<div class="wrap">
  ${crumbNav([['Home', '/'], [c.name, `/category/${c.slug}/`]])}
  <header class="page-head"><h1>${esc(c.name)} MCP servers</h1><p class="lead">${esc(c.blurb)}</p>
  <div class="callout note"><strong>Credential first:</strong> ${md(c.credential)}</div></header>
  ${toolTable(list, categories, 'cat-tools', { showCat: false })}
  ${dead.length ? `<h2>Deprecated in this category</h2><ul>${join(dead, t => `<li><a href="/tools/${t.slug}/">${esc(t.name)}</a> (${t.status})</li>`)}</ul>` : ''}
</div>`;
  return {
    path: `/category/${c.slug}/`, title: c.name.length > 22 ? `${c.name} MCP servers` : `${c.name} MCP servers: read-only presets`,
    description: `${list.length} ${c.short} MCP servers for AI agents, labeled read / write / destructive, with read-only presets for Claude Code, Codex and Cursor.`,
    body,
    jsonld: [crumbs(site, [['Home', '/'], [c.name, `/category/${c.slug}/`]]),
      { '@context': 'https://schema.org', '@type': 'ItemList', name: `${c.name} MCP servers`, itemListElement: list.map((t, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site.url}/tools/${t.slug}/`, name: t.name })) }]
  };
}

// ---------------- Deprecated ----------------
export function deprecatedPage(d) {
  const { site, tools } = d;
  const dead = tools.filter(isDead);
  const body = `
<div class="wrap narrow">
  ${crumbNav([['Home', '/'], ['Deprecated', '/deprecated/']])}
  <header class="page-head"><h1>Deprecated: don't install</h1>
  <p class="lead">These MCP servers are archived or deprecated by their own maintainers. They won't get fixes, and some ask you to migrate for security reasons. If you have one installed, replace it and rotate the token you gave it.</p></header>
  <div class="dep-list">
  ${join(dead, t => `<article class="card dep">
    <h2><a href="/tools/${t.slug}/">${esc(t.name)}</a> ${statusBadge(t.status)}</h2>
    <p>${esc(t.summary)}</p>
    <p><strong>Use instead:</strong> ${t.superseded_by.url.startsWith('/') ? `<a href="${t.superseded_by.url}">${esc(t.superseded_by.label)}</a>` : ext(t.superseded_by.url, esc(t.superseded_by.label))}</p>
    <p class="small muted">Source: ${join(t.sources, s => ext(s.url, esc(s.claim)))} · checked ${fmtDate(t.last_checked)}</p>
  </article>`)}
  </div>
  <p class="small muted">The <a href="/lockdown/">lock-down tool</a> flags these if they appear in your config.</p>
</div>`;
  return { path: '/deprecated/', title: 'Deprecated MCP servers: don\'t install', description: `${dead.length} DevOps MCP servers that are archived or deprecated by their maintainers, and what to use instead.`, body, jsonld: [crumbs(site, [['Home', '/'], ['Deprecated', '/deprecated/']])] };
}

// ---------------- Incidents ----------------
export function incidentsPage(d) {
  const { site, incidents, tools } = d;
  const sorted = [...incidents].sort((a, b) => b.date.localeCompare(a.date));
  const body = `
<div class="wrap narrow">
  ${crumbNav([['Home', '/'], ['Incidents', '/incidents/']])}
  <header class="page-head"><h1>When agents touched prod</h1>
  <p class="lead">Real incidents and advisories, each with sources we opened and read. For each one: which layer would have stopped it. We only list cases with public sources, and we mark disputed ones.</p></header>
  <p class="small muted">Most of these weren't MCP-server failures. They came through a CLI, a token on disk or an over-permissioned role, which is why our presets always start with the credential.</p>
  <p class="small muted">Got a fact wrong, or left out someone's side? Every entry has a correction link. When we change a fact, we add a dated "Updated" line saying what changed, so nothing is edited silently.</p>
  ${join(sorted, i => {
    const [sl, sc] = INC_STATUS[i.status];
    const relTools = i.related_tools.map(s => tools.find(t => t.slug === s)).filter(Boolean);
    return `<article class="card incident" id="${i.slug}">
    <div class="inc-meta"><span class="badge ${sc} sm">${icon(sc === 'warn' ? 'q' : sc === 'info' ? 'info' : 'check')}${sl}</span><span class="muted small">${esc(i.date_label)} · ${esc(i.who)} · ${esc(i.agent)}</span></div>
    <h2><a href="#${i.slug}">${esc(i.title)}</a></h2>
    <p>${esc(i.what)}</p>
    ${i.operator_fixes.length ? `<p class="small"><strong>Fixes reported:</strong> ${esc(i.operator_fixes.join('; '))}.</p>` : ''}
    <div class="callout note"><strong>${esc(LAYER_LABEL[i.layer] || i.layer)}:</strong> ${esc(i.lesson)}</div>
    ${relTools.length ? `<p class="small"><strong>Related presets:</strong> ${relTools.map(t => `<a href="/tools/${t.slug}/">${esc(t.name)}</a>`).join(', ')}</p>` : ''}
    <h3 class="small-h">Sources</h3>${sourcesList(i.sources)}
    ${(i.updates || []).length ? `<ul class="edit-log small muted">${join(i.updates, u => `<li><strong>Updated ${fmtDate(u.date)}:</strong> ${esc(u.note)}</li>`)}</ul>` : ''}
    <p class="small inc-foot">${correctionLink(`Incident: ${i.title}`)}</p>
  </article>`;
  })}
</div>`;
  return { path: '/incidents/', title: 'AI agent incidents and what would have blocked them', description: 'Sourced incidents where AI coding agents deleted production data or bypassed read-only modes, mapped to the controls that would have stopped them.', body, jsonld: [crumbs(site, [['Home', '/'], ['Incidents', '/incidents/']])] };
}

// ---------------- How we label ----------------
export function methodPage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['How we label', '/how-we-label/']])}
  <h1>How we label</h1>
  <p class="lead">Every tool gets two labels: what it can do out of the box, and what it can do with our preset. Both are provisional until we've tested them.</p>
  <h2>Classes</h2>
  <dl class="defs">
    ${join(Object.entries(CLASS), ([k, v]) => `<div><dt>${classBadge(k, { provisional: false })}</dt><dd>${esc(v.desc)}</dd></div>`)}
    <div><dt>${classBadge(null)}</dt><dd>We found no read-only switch. The credential you give it is the only control.</dd></div>
  </dl>
  <p>A server gets the class of its most dangerous tool. A Kubernetes server with 40 read tools and one <code>delete_pod</code> is "Can delete".</p>
  <h2>Flags</h2>
  <dl class="defs">${join(Object.entries(FLAG), ([k, v]) => `<div><dt><span class="chip">${esc(v.label)}</span></dt><dd>${esc(v.desc)}</dd></div>`)}</dl>
  <h2>Verification status</h2>
  <dl class="defs">
    <div><dt>${unverified()}</dt><dd>We read the project's docs or source and wrote the preset from them. We have not run it. <strong>Every preset on the site is in this state today.</strong></dd></div>
    <div><dt><span class="badge fact sm">${icon('check')}Sandbox-tested</span></dt><dd>Planned. We run the preset against a throwaway cluster/account, call each write tool directly (not just check the tool list), and publish the log with the server version and date.</dd></div>
  </dl>
  <p>Why call tools directly? Because in <a href="/incidents/#cve-2026-46519-k8s-readonly-bypass">CVE-2026-46519</a> a read-only mode hid write tools from the list but still let clients call them.</p>
  <h2>The three layers</h2>
  <ol>
    <li><strong>Credential:</strong> read-only RBAC, IAM role or token scope. The only layer that's a real boundary.</li>
    <li><strong>Server flag:</strong> the server's own read-only mode. Our presets set this.</li>
    <li><strong>Agent rules:</strong> Claude Code <code>permissions.deny</code> (<code>mcp__server__tool</code>), Codex <code>default_tools_approval_mode</code> and <code>disabled_tools</code>, Cursor <code>mcpAllowlist</code> in <code>permissions.json</code>. Useful, but Cursor's docs call allowlists "not a security boundary". MCP's <code>readOnlyHint</code> is a hint, not enforcement.</li>
  </ol>
  <h2 id="client-formats">Client formats we follow</h2>
  <p>Each preset is written in the format the client documents. These are the pages we checked (${fmtDate(site.data_checked)}):</p>
  <ul class="sources">
    <li>${ext('https://code.claude.com/docs/en/mcp', 'Claude Code: MCP')} <span class="muted small">: <code>.mcp.json</code>; remote servers need <code>"type": "http"</code>; <code>\${VAR}</code> and <code>\${VAR:-default}</code> expansion</span></li>
    <li>${ext('https://code.claude.com/docs/en/permissions', 'Claude Code: permissions')} <span class="muted small">: <code>mcp__server</code> and <code>mcp__server__tool</code> rules in <code>.claude/settings.json</code></span></li>
    <li>${ext('https://developers.openai.com/codex/mcp', 'Codex: MCP')} <span class="muted small">: <code>[mcp_servers.name]</code> in <code>~/.codex/config.toml</code>, <code>env_http_headers</code>, <code>bearer_token_env_var</code>, <code>default_tools_approval_mode</code></span></li>
    <li>${ext('https://cursor.com/docs/mcp', 'Cursor: MCP')} <span class="muted small">: <code>.cursor/mcp.json</code>; <code>\${env:NAME}</code> interpolation</span></li>
    <li>${ext('https://cursor.com/docs/reference/permissions', 'Cursor: permissions.json')} <span class="muted small">: <code>mcpAllowlist</code>; "Not a security boundary"</span></li>
  </ul>
  <h2>Sources and dates</h2>
  <p>Every claim links the page we read and the date we read it. GitHub stats come from the GitHub API and are refreshed by a script that flags changes (stars, releases, archived, renamed, license). If a repo hasn't been pushed in 180 days we mark it stale.</p>
  <h2>What we don't do</h2>
  <ul>
    <li>We don't accept payment for labels. Affiliate links, if any, are disclosed on the page and never change a label.</li>
    <li>We don't invent incidents. If a story is disputed, we say so and link both sides.</li>
  </ul>
</div>`;
  return { path: '/how-we-label/', title: 'How we label MCP servers', description: 'What read, write and destructive mean on Red Presets, how presets are verified, and the three layers of read-only access for AI agents.', body, jsonld: [crumbs(site, [['Home', '/'], ['How we label', '/how-we-label/']])] };
}

// ---------------- About ----------------
// Owner-provided names only (data/site.json "owner"); nothing here invents a person.
function ownerOf(site) {
  const o = site.owner || {};
  return { org: o.organization || 'RED Standard', legal: o.legal_name || o.organization || 'RED Standard', person: (o.person || '').trim(), url: o.url || '' };
}
function aboutWho(site) {
  const o = ownerOf(site);
  const org = o.url ? `<a href="${esc(o.url)}" rel="noopener">${esc(o.org)}</a>` : esc(o.org);
  return o.person
    ? `${esc(site.name)} is made by ${esc(o.person)} at ${org}, a small independent shop that builds tools for developers who work with AI agents.`
    : `${esc(site.name)} is made and maintained by ${org}, a small independent shop that builds tools for developers who work with AI agents.`;
}
export { ownerOf };

export function aboutPage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['About', '/about/']])}
  <h1>About &amp; disclaimer</h1>
  <p class="lead">${esc(site.name)} is a directory of MCP servers for DevOps and SRE work, with read-only presets for Claude Code, Codex and Cursor. A RED Standard product.</p>
  <h2 id="who">Who's behind it</h2>
  <p>${aboutWho(site)} Everything here starts from one question you should ask before giving an agent any server: what can it break, and what stops it?</p>
  <p>Every label and preset is written by hand from the vendor's own docs or source, with the page and date we read. Nobody pays for a label.</p>
  <h2 id="corrections">Corrections</h2>
  <p>Vendors change flags between releases, and we will get things wrong. ${correctionLink()}. Include the tool, what's wrong and a link to the source. Fixes show the date they were made. Security issues with this site go to <a href="mailto:${SECURITY}">${SECURITY}</a>; see <a href="/disclosure/">our disclosure policy</a>.</p>
  <h2 id="disclaimer">Disclaimer</h2>
  <ul>
    <li><strong>Not legal, security or compliance advice.</strong> This site is general information. Check your own setup and your vendor's current docs before you rely on any preset.</li>
    <li><strong>No warranty.</strong> Presets are provided as-is. A read-only flag can have bugs; vendors change behavior between releases. Use read-only credentials no matter what.</li>
    <li><strong>Provisional labels.</strong> Every label today comes from documentation and has not been tested by us in a sandbox.</li>
    <li><strong>Trademarks</strong> belong to their owners. We're not affiliated with or endorsed by any vendor listed.</li>
  </ul>
  <p>Full terms: <a href="/terms/">Terms of use</a>.</p>
  <h2 id="affiliates">Affiliate disclosure</h2>
  <p>No affiliate links. If that changes, links will be marked on the page where they appear, and they will never change a label or a preset.</p>
  <h2 id="license">License</h2>
  <p>Config snippets and presets are MIT-0: copy them into your setup, no credit needed. The site's code is MIT. The tool data (labels, flags, sources) is CC BY 4.0: grab it all as <a href="/data/tools.json">tools.json</a> and reuse it with a link back to ${esc(site.domain)}.</p>
  <h2 id="privacy">Privacy</h2>
  <p>The <a href="/lockdown/">lock-down tool</a> runs entirely in your browser; your config is not uploaded. The site sets no cookies, loads no third-party scripts and has no analytics. Our host may keep standard server logs (IP address, page, time) for security.</p>
</div>`;
  return { path: '/about/', title: 'About & disclaimer', description: `About ${site.name}, a RED Standard product: who makes it, corrections, disclaimer, licenses and privacy.`, body, jsonld: [crumbs(site, [['Home', '/'], ['About', '/about/']])] };
}

// ---------------- Terms ----------------
export function termsPage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['Terms', '/terms/']])}
  <h1>Terms of use</h1>
  <p class="lead">Short version: the presets are free, unverified and come with no warranty. Always use a read-only credential.</p>
  <p class="small muted">Last updated ${fmtDate(site.terms_updated || site.data_checked)}. ${esc(site.domain)} is operated by ${esc(ownerOf(site).legal)}.</p>
  <h2>1. What this site is</h2>
  <p>${esc(site.name)} publishes labels, configuration presets and a browser-based tool that rewrites MCP configuration files. It is general information, not legal, security or compliance advice.</p>
  <h2>2. No warranty</h2>
  <p>Everything here is provided "as is" and "as available", without warranties of any kind, express or implied, including fitness for a particular purpose and non-infringement. Labels come from vendor documentation and are not tested by us. A preset may be wrong, out of date, or may not stop a server from changing your systems. A server's read-only flag can have bugs. The only reliable control is a credential that can't write.</p>
  <h2>3. Your responsibility</h2>
  <p>You are responsible for what you install and run, and for the access you give any AI agent or MCP server. Review every config before you use it, and test it outside production first.</p>
  <h2>4. Limitation of liability</h2>
  <p>To the extent the law allows, ${esc(ownerOf(site).legal)} is not liable for any indirect, incidental, special or consequential damages, or for any loss of data, revenue or systems, arising from use of this site, its presets or its tools. Where liability can't be excluded, it is limited to US $50.</p>
  <h2>5. Licenses</h2>
  <ul>
    <li>Config snippets and presets you copy or download from the site: <a href="/LICENSE-SNIPPETS.txt">MIT No Attribution (MIT-0)</a>. Paste them anywhere, no credit needed.</li>
    <li>The site's own code: <a href="/LICENSE.txt">MIT License</a>.</li>
    <li>Tool data (labels, flags, sources), including the <a href="/data/tools.json">tools.json download</a>: <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">CC BY 4.0</a>. Credit "${esc(site.name)} (${esc(site.domain)})".</li>
    <li>Fonts: Inter and a monospace font, both under the SIL OFL. The license texts are in <a href="/fonts/LICENSE-Inter.txt">/fonts/</a>.</li>
  </ul>
  <h2>6. Third parties</h2>
  <p>Product names and trademarks belong to their owners. Links to other sites are for reference; we don't control them.</p>
  <h2>7. Changes</h2>
  <p>We may update these terms. The date above shows the latest version.</p>
  <h2>8. Contact</h2>
  <p><a href="mailto:${HELLO}">${HELLO}</a></p>
  ${site.launch?.governing_law ? `<h2>9. Governing law</h2>\n  <p>These terms are governed by the laws of ${esc(site.launch.governing_law)}, without regard to its conflict-of-law rules.</p>` : ''}
</div>`;
  return { path: '/terms/', title: 'Terms of use', description: `Terms of use for ${site.name}: free, unverified presets with no warranty. Always use a read-only credential.`, body, jsonld: [crumbs(site, [['Home', '/'], ['Terms', '/terms/']])] };
}

// ---------------- Disclosure ----------------
export function disclosurePage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['Disclosure policy', '/disclosure/']])}
  <h1>Disclosure policy</h1>
  <p class="lead">Two kinds of reports: problems with this site, and read-only modes in MCP servers that don't hold.</p>
  <h2 id="site">Security issues with ${esc(site.domain)}</h2>
  <p>Email <a href="mailto:${SECURITY}">${SECURITY}</a>. Machine-readable contact: <a href="/.well-known/security.txt">security.txt</a>. We'll acknowledge within 3 business days. Please don't run automated scanners at volume or access data that isn't yours. We won't take legal action over good-faith research that follows this policy.</p>
  <h2 id="maintainers">For MCP server maintainers</h2>
  <ul>
    <li><strong>A label is wrong.</strong> ${correctionLink('Maintainer correction')}. Link the doc, release or commit. We fix confirmed errors and show the date.</li>
    <li><strong>We found a read-only bypass in your server.</strong> We report it to you privately first, through your security policy or a private security advisory on the repo, and wait for a fix or 90 days, whichever comes first, before we publish details. In the meantime the label may change to "No read-only mode" without saying why.</li>
    <li><strong>A published CVE or advisory.</strong> We link your advisory and the fixed version, and our lock-down tool flags versions below it.</li>
  </ul>
  <h2>What we publish</h2>
  <p>Only what's in public sources, with links. We don't publish exploit code.</p>
</div>`;
  return { path: '/disclosure/', title: 'Disclosure policy', description: `How to report security issues with ${site.domain}, and how we handle label corrections and read-only bypasses with MCP server maintainers.`, body, jsonld: [crumbs(site, [['Home', '/'], ['Disclosure policy', '/disclosure/']])] };
}

// ---------------- Lockdown ----------------
export function lockdownPage(d) {
  const { site, tools } = d;
  const known = tools.filter(t => t.lockdown).length;
  const liveKnown = tools.filter(t => t.lockdown && !isDead(t)).length;
  const body = `
<div class="wrap">
  ${crumbNav([['Home', '/'], ['Lock down my config', '/lockdown/']])}
  <header class="page-head"><h1>Lock down my config</h1>
  <p class="lead">Paste your <code>mcp.json</code>. We recognize the ${liveKnown} servers in the directory, plus ${known - liveKnown} deprecated ones so we can warn you off them. We switch on read-only flags and tell you which servers have none.</p>
  <p class="privacy">${icon('lock')}<span>Runs entirely in your browser. Nothing is uploaded: this page can only fetch its own files (<a href="/assets/lockdown.js">read the code</a>). <strong>Remove tokens before pasting</strong>: browser extensions can read anything on a page.</span></p></header>
  <noscript><p class="callout warn">This tool needs JavaScript. Without it, use the presets on each tool page.</p></noscript>
  <div class="lock-grid" id="lock-grid">
    <div>
      <label for="cfg" class="label">Your config</label>
      <p class="small muted helper" id="cfg-help">Works with Claude Code, Cursor and VS Code files. Comments are fine.</p>
      <textarea id="cfg" spellcheck="false" autocomplete="off" rows="12" aria-describedby="cfg-help" placeholder='{ "mcpServers": { ... } }'></textarea>
      <div class="btn-row one-row">
        <button class="btn" id="run" type="button">Lock it down</button>
        <details class="menu" id="samples"><summary class="btn ghost">Try a sample</summary>
          <div class="menu-pop">
            <button type="button" data-sample="mixed">Claude Code sample <span class="muted">(12 servers)</span></button>
            <button type="button" data-sample="cursor">Cursor sample <span class="muted">(3 servers)</span></button>
          </div>
        </details>
        <button class="btn text" type="button" id="clear">Clear</button>
      </div>
      <p class="small muted">Ctrl/⌘ + Enter also runs it. The box clears when you leave the page.</p>
      <p id="ld-status" class="sr" role="status" aria-live="polite"></p>
    </div>
    <div id="out">
      <div class="card soft empty"><div class="ghost" aria-hidden="true"><div class="sum"><span class="sum-item s-locked"><strong>8</strong> locked</span><span class="sum-item s-no-readonly"><strong>1</strong> with no read-only mode</span></div><div class="code diff"><pre><code><span class="ln">"grafana": {</span><span class="ln del">  "args": ["-y", "mcp-grafana"]</span><span class="ln add">  "args": ["-y", "mcp-grafana", <mark class="new">"--disable-write"</mark>]</span></code></pre></div></div><p class="muted">Results show up here: a summary, then a locked-down <code>mcp.json</code> with every change highlighted, the same servers for Codex <code>config.toml</code>, and a deny list for Claude Code.</p><p class="small muted">We only lock what we can see. A server started through a shell, a script, a launcher like <code>sudo</code> or <code>ssh</code>, <code>docker compose</code>, an env file or a proxy stays exactly as you wrote it and goes on the deny list.</p><p class="small muted">"Locked" means we recognized every part of how the server starts and switched on its documented read-only setting. Anything we don't recognize stays as you wrote it and goes on the deny list. The switches come from vendor docs; none are sandbox-tested yet.</p></div>
    </div>
  </div>
</div>`;
  return {
    path: '/lockdown/', title: 'Lock down my MCP config', description: 'Paste your mcp.json and get a read-only version: documented flags applied, Codex TOML, and warnings for servers with no read-only mode. Runs locally.',
    body, scripts: ['/assets/lockdown-ui.js'],
    jsonld: [crumbs(site, [['Home', '/'], ['Lock down my config', '/lockdown/']]),
      { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Lock down my MCP config', url: site.url + '/lockdown/', applicationCategory: 'DeveloperApplication', operatingSystem: 'Any (browser)', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }]
  };
}

export function notFound(d) {
  const popular = ['kubernetes-mcp-server', 'mcp-grafana', 'github-mcp-server'].map(s => d.tools.find(t => t.slug === s && !isDead(t))).filter(Boolean);
  const body = `<div class="wrap narrow nf">
  <h1>Hmm, nothing here</h1>
  <p class="lead">That page doesn't exist, or it moved. Try a search instead.</p>
  <form class="nf-search" role="search" action="/" method="get" data-site-search hidden>
    <label class="sr" for="nfq">Search the tools</label>
    <input id="nfq" name="q" type="search" placeholder="Search tools, flags, CVEs" autocomplete="off" enterkeyhint="search">
    <button type="submit" class="btn ghost sm">Search</button>
  </form>
  <h2>Popular presets</h2>
  <ul class="nf-tools">${popular.map(t => `<li><a href="/tools/${t.slug}/"><strong>${esc(t.name)}</strong><span class="small muted">${esc(plain(t.summary))}</span></a></li>`).join('')}</ul>
  <div class="card soft nf-cta"><p><strong>Got an mcp.json already?</strong> Paste it in and we'll switch on every read-only flag we know about.</p><a class="btn" href="/lockdown/">${icon('lock')}Lock down my config</a></div>
  <p class="small muted"><a href="/">Go home</a> · <a href="/#tools">Browse all tools</a> · <a href="/deprecated/">Deprecated servers</a></p>
</div>`;
  return { path: '/404.html', title: 'Not found', description: 'This page does not exist on Red Presets. Browse read-only MCP presets instead.', noindex: true, body };
}
