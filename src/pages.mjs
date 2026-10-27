import { esc, md, plain, join, ext, fmtDate, num } from './html.mjs';
import { CLASS, FLAG, icon, classBadge, flagChips, statusBadge, unverified, classPath, toolTable, toolCard, sourcesList, codeBlock, tabs, newsletterForm } from './components.mjs';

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
  const withPreset = live.filter(t => t.labels.preset_class === 'read').length;
  const noRo = live.filter(t => !t.labels.preset_class).length;
  const gf = tools.find(t => t.slug === 'mcp-grafana');
  const body = `
<section class="hero">
  <div class="wrap hero-grid">
  <div>
    <p class="eyebrow">${icon('lock')} ${live.length} DevOps MCP servers · ${withPreset} with a read-only preset</p>
    <h1>Let your AI agent look at prod.<br><span class="accent">Not change it.</span></h1>
    <p class="lead">Read-only MCP setups for Kubernetes, Terraform, cloud, observability and CI — for Claude Code, Codex and Cursor. Every server is labeled <strong>read</strong>, <strong>write</strong> or <strong>destructive</strong>, with the exact flag that makes it read-only.</p>
    <div class="cta-row">
      <a class="btn" href="/lockdown/">${icon('lock')}Lock down my mcp.json</a>
      <a class="btn ghost" href="#tools">Browse ${live.length} tools</a>
    </div>
    <p class="small note">All labels and presets are provisional until we test them in a sandbox. <a href="/how-we-label/">How we label</a>.</p>
  </div>
  <figure class="hero-demo">
    <div class="demo-head"><span class="demo-file">.mcp.json · grafana</span><span class="demo-path">${classBadge(gf?.labels.default_class || 'write', { small: true })}<span class="arrow" aria-hidden="true">→</span><span class="sr">with our preset:</span>${classBadge('read', { small: true })}</span></div>
<pre><code>"args": [
  "run", "--rm", "-i", "-e", …,
  "grafana/mcp-grafana",
  "-t", "stdio",
<ins><span class="sr">Added: </span>  "--disable-write"</ins>]</code></pre>
    <figcaption><a href="/tools/mcp-grafana/">See the Grafana preset</a> for Claude Code, Codex and Cursor.</figcaption>
  </figure>
  </div>
</section>

<section class="wrap layers" aria-labelledby="layers-h">
  <h2 id="layers-h">Read-only takes three layers</h2>
  <ol class="layer-list">
    <li><span class="n">1</span><div><strong>Credential.</strong> Give the agent a read-only role or token (Kubernetes <code>view</code>, AWS ViewOnlyAccess, a read-only PAT). This is the only layer that holds if everything else fails.</div></li>
    <li><span class="n">2</span><div><strong>Server flag.</strong> Turn on the server's read-only mode, like <code>--read-only</code> or <code>--disable-write</code>. Our presets do this.</div></li>
    <li><span class="n">3</span><div><strong>Agent rules.</strong> Deny or prompt for write tools in Claude Code, Codex or Cursor. Helpful, but not a boundary: Cursor's own docs call its allowlist "not a security boundary", and a prompt only helps if someone reads it.</div></li>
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
    <p class="muted small">${noRo} have no known read-only mode — for those, the credential is your only control.</p>
  </div>
  <div class="filters" role="search">
    <label class="sr" for="q">Search tools</label>
    <input id="q" type="search" placeholder="Search: grafana, terraform, argo…" data-filter-input autocomplete="off">
    <div class="seg" role="group" aria-label="Filter by preset">
      <button type="button" class="on" data-filter="all" aria-pressed="true">All</button>
      <button type="button" data-filter="read" aria-pressed="false">${icon('lock')}Read-only preset</button>
      <button type="button" data-filter="none" aria-pressed="false">No read-only mode</button>
    </div>
  </div>
  ${toolTable(live, categories)}
  <p class="small muted" data-filter-empty hidden>No tools match. <a href="/deprecated/">Check the deprecated list</a>.</p>
  <p class="small muted">Stars and releases from GitHub, fetched ${fmtDate(site.stats_fetched)}. <sup>*</sup> provisional label.</p>
</section>

<section class="wrap split">
  <div class="card soft">
    <h2>Incidents, and what would have stopped them</h2>
    <p class="muted">${incidents.length} real cases with sources: agents that deleted databases, and a read-only mode that wasn't. Each one is mapped to the layer that would have blocked it.</p>
    <ul class="plain-list">${join(incidents.slice(0, 3), i => `<li><a href="/incidents/#${i.slug}">${esc(i.title)}</a></li>`)}</ul>
    <a href="/incidents/">All incidents →</a>
  </div>
  <div class="card soft">
    <h2>Don't install these</h2>
    <p class="muted">${tools.filter(isDead).length} MCP servers that are archived or deprecated by their own maintainers, with what to use instead.</p>
    <a href="/deprecated/">Deprecated list →</a>
    <h2 class="mt">Weekly: what changed</h2>
    <p class="muted">New read-only flags, deprecations and advisories for DevOps MCP servers.</p>
    ${newsletterForm('home')}
  </div>
</section>`;
  return {
    path: '/', title: site.name, description: site.description, body,
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'WebSite', name: site.name, url: site.url + '/', description: site.description },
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
  const alt = dead ? null : tools.filter(x => x.slug !== t.slug && !isDead(x) && x.categories.some(c => t.categories.includes(c)) && x.labels.preset_class === 'read').slice(0, 3);

  let presetHtml;
  if (dead) {
    presetHtml = `<div class="callout stop"><strong>Don't install this.</strong> It's ${t.status}. ${t.superseded_by ? `Use ${t.superseded_by.url.startsWith('/') ? `<a href="${t.superseded_by.url}">${esc(t.superseded_by.label)}</a>` : ext(t.superseded_by.url, esc(t.superseded_by.label))} instead.` : ''}</div>`;
  } else if (!preset) {
    presetHtml = `<div class="callout warn"><strong>No preset yet.</strong> We haven't confirmed an install command for this server. Start with the credential layer below.</div>`;
  } else {
    const changes = preset.changes.length ? `<p class="small"><strong>What the preset changes:</strong> ${preset.changes.map(c => `<code>${esc(c)}</code>`).join(' · ')}</p>` : '';
    const warns = preset.warnings.length ? `<ul class="warn-list">${join(preset.warnings, w => `<li>${md(w)}</li>`)}</ul>` : '';
    const extra = join(preset.files, f => codeBlock(f.content, { file: f.path }));
    const head = preset.locked
      ? `<div class="preset-status">${classBadge('read', { small: true })} ${unverified()}</div>`
      : `<div class="callout warn"><strong>No read-only mode known.</strong> This config is the vendor default plus an approval prompt on every tool. It is <em>not</em> read-only — the credential is what protects you. ${unverified()}</div>`;
    presetHtml = `${head}${changes}${warns}
    ${tabs('preset', [
      { label: 'Claude Code', html: codeBlock(preset.claude, { file: '.mcp.json', lang: 'json' }) + (preset.claudeSettings ? codeBlock(preset.claudeSettings, { file: '.claude/settings.json', lang: 'json' }) : `<p class="small muted">Optional third layer: add <code>"deny": ["mcp__${esc(preset.key)}__&lt;write tool&gt;"]</code> under <code>permissions</code> in <code>.claude/settings.json</code>.</p>`) + extra },
      { label: 'Codex', html: codeBlock(preset.codex, { file: '~/.codex/config.toml', lang: 'toml' }) + `<p class="small muted"><code>default_tools_approval_mode = "${preset.locked ? 'writes' : 'prompt'}"</code> ${preset.locked ? 'asks before any tool the server does not mark read-only.' : 'asks before every tool call.'}</p>` + extra },
      { label: 'Cursor', html: codeBlock(preset.cursor, { file: '.cursor/mcp.json', lang: 'json' }) + `<p class="small muted">Don't add write tools to <code>mcpAllowlist</code> in <code>.cursor/permissions.json</code> — leave them on approval. ${ext('https://cursor.com/docs/reference/permissions', "Cursor's docs")} say the allowlist is not a security boundary.</p>` + extra }
    ])}`;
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
      ${dead ? '' : `<div class="arrow big" aria-hidden="true">→</div><div><span class="kicker">With our preset</span>${classBadge(t.labels.preset_class)}</div>`}
      ${t.labels.flags.length ? `<div><span class="kicker">Flags</span>${flagChips(t.labels.flags)}</div>` : ''}
    </div>
    <p class="small muted">Labels are provisional (from ${t.labels.basis === 'readme' ? 'the project README/docs' : t.labels.basis === 'vendor-docs' ? 'vendor docs' : 'search results only'}, checked ${fmtDate(t.last_checked)}). ${t.tested.status === 'unverified' ? 'Not yet tested in our sandbox.' : ''}</p>
  </header>

  <section aria-labelledby="ro-h">
    <h2 id="ro-h">Read-only switch</h2>
    <p>${md(t.readonly.summary)}</p>
  </section>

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

  ${t.affiliate ? `<p class="small muted disclosure">Affiliate disclosure: we may join ${esc(t.affiliate.program.replace(/ \(.*\)$/, ''))}. No affiliate link is active on this page today, and it does not affect the label.</p>` : ''}

  <section aria-labelledby="facts-h">
    <h2 id="facts-h">Facts</h2>
    <dl class="facts">${join(facts, ([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
  </section>

  <section aria-labelledby="src-h">
    <h2 id="src-h">Sources</h2>
    ${sourcesList(t.sources)}
    <p class="small muted">Spotted something wrong? Labels change when vendors change. Corrections are welcome (contact details coming at launch).</p>
  </section>

  ${alt && alt.length ? `<section aria-labelledby="alt-h"><h2 id="alt-h">Read-only alternatives in ${esc(cat.short)}</h2><div class="grid">${join(alt, toolCard)}</div></section>` : ''}
</div>`;
  return {
    path: `/tools/${t.slug}/`, title: `${t.name} read-only preset`,
    description: `${t.name}: ${CLASS[t.labels.default_class].label.toLowerCase()} by default. ${plain(t.readonly.summary).slice(0, 110)}`.slice(0, 158),
    body,
    jsonld: [
      crumbs(site, [['Home', '/'], [cat.name, `/category/${cat.slug}/`], [t.name, `/tools/${t.slug}/`]]),
      { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: t.name, applicationCategory: 'DeveloperApplication', operatingSystem: 'Cross-platform', description: t.summary, url: t.source.url, publisher: { '@type': 'Organization', name: t.vendor.name }, ...(t.source.license ? { license: t.source.license } : {}) }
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
  ${toolTable(list, categories, 'cat-tools')}
  ${dead.length ? `<h2>Deprecated in this category</h2><ul>${join(dead, t => `<li><a href="/tools/${t.slug}/">${esc(t.name)}</a> — ${t.status}</li>`)}</ul>` : ''}
</div>`;
  return {
    path: `/category/${c.slug}/`, title: `${c.name} MCP servers: read-only presets`,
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
  <header class="page-head"><h1>Deprecated — don't install</h1>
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
  <p class="small muted">Honest note: most of these were not MCP-server failures. They came through a CLI, a token on disk, or an over-permissioned role — which is why our presets always start with the credential.</p>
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
  </article>`;
  })}
</div>`;
  return { path: '/incidents/', title: 'AI agent production incidents, and what would have blocked them', description: 'Sourced incidents where AI coding agents deleted production data or bypassed read-only modes, mapped to the controls that would have stopped them.', body, jsonld: [crumbs(site, [['Home', '/'], ['Incidents', '/incidents/']])] };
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
    <div><dt>${unverified()}</dt><dd>We read the vendor's docs or source and wrote the preset from them. We have not run it. <strong>Every preset on the site is in this state today.</strong></dd></div>
    <div><dt><span class="badge fact sm">${icon('check')}Sandbox-tested</span></dt><dd>Planned. We run the preset against a throwaway cluster/account, call each write tool directly (not just check the tool list), and publish the log with the server version and date.</dd></div>
  </dl>
  <p>Why call tools directly? Because in <a href="/incidents/#cve-2026-46519-k8s-readonly-bypass">CVE-2026-46519</a> a read-only mode hid write tools from the list but still let clients call them.</p>
  <h2>The three layers</h2>
  <ol>
    <li><strong>Credential</strong> — read-only RBAC, IAM role or token scope. The only layer that's a real boundary.</li>
    <li><strong>Server flag</strong> — the server's own read-only mode. Our presets set this.</li>
    <li><strong>Agent rules</strong> — Claude Code <code>permissions.deny</code> (<code>mcp__server__tool</code>), Codex <code>default_tools_approval_mode</code> and <code>disabled_tools</code>, Cursor <code>mcpAllowlist</code> in <code>permissions.json</code>. Useful, but Cursor's docs call allowlists "not a security boundary". MCP's <code>readOnlyHint</code> is a hint, not enforcement.</li>
  </ol>
  <h2 id="client-formats">Client formats we follow</h2>
  <p>Each preset is written in the format the client documents. These are the pages we checked (${fmtDate(site.data_checked)}):</p>
  <ul class="sources">
    <li>${ext('https://code.claude.com/docs/en/mcp', 'Claude Code: MCP')} <span class="muted small">— <code>.mcp.json</code>; remote servers need <code>"type": "http"</code>; <code>\${VAR}</code> and <code>\${VAR:-default}</code> expansion</span></li>
    <li>${ext('https://code.claude.com/docs/en/permissions', 'Claude Code: permissions')} <span class="muted small">— <code>mcp__server</code> and <code>mcp__server__tool</code> rules in <code>.claude/settings.json</code></span></li>
    <li>${ext('https://developers.openai.com/codex/mcp', 'Codex: MCP')} <span class="muted small">— <code>[mcp_servers.name]</code> in <code>~/.codex/config.toml</code>, <code>env_http_headers</code>, <code>bearer_token_env_var</code>, <code>default_tools_approval_mode</code></span></li>
    <li>${ext('https://cursor.com/docs/mcp', 'Cursor: MCP')} <span class="muted small">— <code>.cursor/mcp.json</code>; <code>\${env:NAME}</code> interpolation</span></li>
    <li>${ext('https://cursor.com/docs/reference/permissions', 'Cursor: permissions.json')} <span class="muted small">— <code>mcpAllowlist</code>; "Not a security boundary"</span></li>
  </ul>
  <h2>Sources and dates</h2>
  <p>Every claim links the page we read and the date we read it. GitHub stats come from the GitHub API and are refreshed by a script that flags changes (stars, releases, archived, renamed, license). If a repo hasn't been pushed in 180 days we mark it stale.</p>
  <h2>What we don't do</h2>
  <ul>
    <li>We don't accept payment for labels. Affiliate links, if any, are disclosed on the page and never change a label.</li>
    <li>We don't invent incidents. If a story is disputed, we say so and link both sides.</li>
  </ul>
</div>`;
  return { path: '/how-we-label/', title: 'How we label MCP servers', description: 'What read, write and destructive mean on RED Presets, how presets are verified, and the three layers of read-only access for AI agents.', body, jsonld: [crumbs(site, [['Home', '/'], ['How we label', '/how-we-label/']])] };
}

// ---------------- About ----------------
export function aboutPage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['About', '/about/']])}
  <h1>About &amp; disclaimer</h1>
  <p class="lead">${esc(site.name)} is a directory of MCP servers for DevOps and SRE work, with read-only presets for Claude Code, Codex and Cursor. It's a RED product.</p>
  <p>The name comes from the company, not from red-teaming. The job here is the opposite of attacking: letting agents look at production without being able to change it.</p>
  <h2 id="disclaimer">Disclaimer</h2>
  <ul>
    <li><strong>Not legal, security or compliance advice.</strong> This site is general information. Check your own setup and your vendor's current docs before you rely on any preset.</li>
    <li><strong>No warranty.</strong> Presets are provided as-is. A read-only flag can have bugs; vendors change behavior between releases. Use read-only credentials no matter what.</li>
    <li><strong>Provisional labels.</strong> Labels marked <sup>*</sup> come from documentation and have not been tested by us.</li>
    <li><strong>Trademarks</strong> belong to their owners. We're not affiliated with or endorsed by any vendor listed, unless stated.</li>
  </ul>
  <h2 id="affiliates">Affiliate disclosure</h2>
  <p class="callout warn"><strong>Placeholder.</strong> We may join affiliate programs for some listed products in the future. If we do, links will be marked on the page where they appear. Affiliate relationships never change a label or a preset. No affiliate links are active today.</p>
  <h2>Privacy</h2>
  <p>The <a href="/lockdown/">lock-down tool</a> runs entirely in your browser; your config is not uploaded. The site loads no third-party scripts. The newsletter form is not connected yet.</p>
</div>`;
  return { path: '/about/', title: 'About & disclaimer', description: 'About RED Presets, plus disclaimer (not legal advice), affiliate disclosure and privacy.', body, jsonld: [crumbs(site, [['Home', '/'], ['About', '/about/']])] };
}

// ---------------- Newsletter ----------------
export function newsletterPage(d) {
  const { site } = d;
  const body = `
<div class="wrap narrow prose">
  ${crumbNav([['Home', '/'], ['Newsletter', '/newsletter/']])}
  <h1>The read-only weekly</h1>
  <p class="lead">One short email a week on what changed in DevOps MCP servers: new read-only flags, deprecations, advisories and new incidents.</p>
  <div class="card soft">${newsletterForm('page')}</div>
  <ul>
    <li>What changed: releases that add or remove read-only modes</li>
    <li>New advisories and incidents, with sources</li>
    <li>One preset, explained</li>
  </ul>
  <p class="small muted">No spam, unsubscribe any time — once it's live.</p>
</div>`;
  return { path: '/newsletter/', title: 'Newsletter: the read-only weekly', description: 'A weekly email on read-only flags, deprecations and advisories for DevOps MCP servers.', body, jsonld: [crumbs(site, [['Home', '/'], ['Newsletter', '/newsletter/']])] };
}

// ---------------- Lockdown ----------------
export function lockdownPage(d) {
  const { site, tools } = d;
  const known = tools.filter(t => t.lockdown).length;
  const body = `
<div class="wrap">
  ${crumbNav([['Home', '/'], ['Lock down my config', '/lockdown/']])}
  <header class="page-head"><h1>Lock down my config</h1>
  <p class="lead">Paste your <code>mcp.json</code>. We recognize ${known} servers (including deprecated ones), switch on their read-only modes, and tell you which ones have none.</p>
  <p class="privacy">${icon('lock')}<span>Runs entirely in your browser. Nothing is uploaded — this page has no network access beyond loading itself. Still, consider removing tokens before pasting.</span></p></header>
  <div class="lock-grid">
    <div>
      <label for="cfg" class="label">Your config <span class="muted small">(Claude Code <code>.mcp.json</code>, Cursor <code>.cursor/mcp.json</code>, VS Code <code>mcp.json</code>; comments OK)</span></label>
      <textarea id="cfg" spellcheck="false" autocomplete="off" rows="18" placeholder='{ "mcpServers": { ... } }'></textarea>
      <div class="btn-row">
        <button class="btn" id="run" type="button">Lock it down</button>
        <button class="btn ghost" type="button" data-sample="mixed">Try a sample</button>
        <button class="btn ghost" type="button" data-sample="cursor">Cursor sample</button>
      </div>
      <p id="err" class="error" role="alert" hidden></p>
      <p id="ld-status" class="sr" role="status" aria-live="polite"></p>
    </div>
    <div id="out">
      <div class="card soft empty"><p class="muted">Results show up here: a locked-down <code>mcp.json</code>, the same servers for Codex <code>config.toml</code>, and a deny list for Claude Code.</p><p class="small muted">Every change comes from documented flags. None are sandbox-tested yet. ${unverified()}</p></div>
    </div>
  </div>
</div>`;
  return {
    path: '/lockdown/', title: 'Lock down my MCP config', description: 'Paste your mcp.json and get a read-only version: known flags applied, Codex config.toml output, and warnings for servers with no read-only mode. Runs in your browser.',
    body, scripts: ['/assets/lockdown-ui.js'],
    jsonld: [crumbs(site, [['Home', '/'], ['Lock down my config', '/lockdown/']]),
      { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Lock down my MCP config', url: site.url + '/lockdown/', applicationCategory: 'DeveloperApplication', operatingSystem: 'Any (browser)', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }]
  };
}

export function notFound(d) {
  return { path: '/404.html', title: 'Not found', description: 'This page does not exist on RED Presets. Browse read-only MCP presets instead.', noindex: true, body: `<div class="wrap narrow"><h1>Not found</h1><p>That page doesn't exist. <a href="/">Go home</a> or <a href="/#tools">browse tools</a>.</p></div>` };
}
