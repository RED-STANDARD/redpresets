// Static site build: data/*.json -> dist/
import fs from 'node:fs';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';
import { layout } from '../src/layout.mjs';
import * as P from '../src/pages.mjs';
import { buildPreset } from '../src/presets.mjs';
import { rulesFromTools, ENGINE_VERSION } from '../src/assets/lockdown.js';
import { fmtDate } from '../src/html.mjs';
import { HEADER_CSP } from '../src/csp.mjs';

const DIST = path.join(ROOT, 'dist');
const t0 = Date.now();
const d = loadData();
d.site.data_checked_label = fmtDate(d.site.data_checked);
const catOrder = Object.fromEntries(d.categories.map((c, i) => [c.slug, i]));
d.tools.sort((a, b) => (catOrder[a.categories[0]] - catOrder[b.categories[0]]) || a.name.localeCompare(b.name));

const rules = rulesFromTools(d.tools);
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const pages = [];
function emit(page) {
  // Per-tool OG images come from `npm run brand`; fall back to the site image if one is missing.
  if (page.og && page.og !== '/og.png' && !fs.existsSync(path.join(ROOT, 'src/static', page.og))) { page = { ...page, og: '/og.png', ogAlt: '' }; }
  const html = layout({ site: d.site, ...page });
  const file = page.path.endsWith('.html') ? page.path : page.path + 'index.html';
  const out = path.join(DIST, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  if (!page.noindex) pages.push(page.path);
}

emit(P.home(d));
for (const t of d.tools) emit(P.toolPage(d, t, buildPreset(t, rules, { date: d.site.data_checked })));
for (const c of d.categories) emit(P.categoryPage(d, c));
for (const f of ['deprecatedPage', 'incidentsPage', 'methodPage', 'aboutPage', 'termsPage', 'disclosurePage', 'lockdownPage', 'notFound']) emit(P[f](d));

// assets
const assets = path.join(DIST, 'assets');
fs.mkdirSync(assets, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'src/assets'))) fs.copyFileSync(path.join(ROOT, 'src/assets', f), path.join(assets, f));
fs.writeFileSync(path.join(assets, 'rules.json'), JSON.stringify({ engine_version: ENGINE_VERSION, generated: d.site.data_checked, rules }));
for (const f of fs.readdirSync(path.join(ROOT, 'test/samples'))) fs.copyFileSync(path.join(ROOT, 'test/samples', f), path.join(assets, 'sample-' + f));

fs.cpSync(path.join(ROOT, 'src/static'), DIST, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(DIST, 'LICENSE.txt'));
fs.copyFileSync(path.join(ROOT, 'LICENSE-DATA'), path.join(DIST, 'LICENSE-DATA.txt'));
fs.copyFileSync(path.join(ROOT, 'LICENSE-SNIPPETS'), path.join(DIST, 'LICENSE-SNIPPETS.txt'));

// Public data download (backs the CC BY 4.0 claim). Internal matching rules stay in assets/rules.json.
const PUBLIC = ['slug', 'name', 'summary', 'categories', 'vendor', 'source', 'status', 'superseded_by', 'labels', 'readonly', 'credential_layer', 'gotchas', 'alternatives', 'tested', 'sources', 'last_checked'];
fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'data/tools.json'), JSON.stringify({
  name: `${d.site.name} tool data`, url: `${d.site.url}/data/tools.json`,
  license: 'CC-BY-4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', attribution: `${d.site.name} (${d.site.domain})`,
  data_checked: d.site.data_checked, note: 'Labels are provisional: taken from vendor docs, not yet tested in a sandbox.',
  categories: d.categories.map(({ slug, name }) => ({ slug, name })),
  tools: d.tools.map(t => Object.fromEntries(PUBLIC.filter(k => t[k] !== undefined).map(k => [k, t[k]])))
}, null, 2) + '\n');

// security.txt (RFC 9116). Expires is derived from data_checked (not the build clock) so the same
// data always builds the same file. Re-check the data and rebuild at least every ~11 months.
const expires = new Date(Date.parse(d.site.data_checked + 'T00:00:00Z') + 330 * 864e5);
if (!(expires > new Date())) throw new Error(`security.txt would have expired on ${expires.toISOString().slice(0, 10)}: re-check the data, bump data_checked and rebuild`);
fs.mkdirSync(path.join(DIST, '.well-known'), { recursive: true });
fs.writeFileSync(path.join(DIST, '.well-known/security.txt'), [
  ...(d.site.launch?.email_live === true ? [] : ['# Not live yet: this address starts delivering at launch.']),
  'Contact: mailto:security@' + d.site.domain,
  'Expires: ' + expires.toISOString().replace(/\.\d+Z$/, 'Z'),
  'Preferred-Languages: en',
  `Canonical: ${d.site.url}/.well-known/security.txt`,
  `Policy: ${d.site.url}/disclosure/`, ''
].join('\n'));
fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${d.site.url}/sitemap.xml\n`);
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(p => `  <url><loc>${d.site.url}${p}</loc><lastmod>${d.site.data_checked}</lastmod></url>`).join('\n')}\n</urlset>\n`);
// Cloudflare Pages headers. The meta CSP mirrors these directives (minus frame-ancestors); validate.mjs checks they match.
// No long cache on /assets: file names are not hashed, so Pages' default revalidation keeps deploys consistent.
fs.writeFileSync(path.join(DIST, '_headers'), `/*
  Content-Security-Policy: ${HEADER_CSP}
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()

# Stops the edge rewriting the page where people paste configs (analytics beacon, email obfuscation).
# Only here: no-transform can also turn off edge compression. Check content-encoding on the preview.
/lockdown/*
  Cache-Control: public, max-age=0, must-revalidate, no-transform

https://:project.pages.dev/*
  X-Robots-Tag: noindex

https://:version.:project.pages.dev/*
  X-Robots-Tag: noindex
`);

console.log(`built ${pages.length} pages + 404 in ${Date.now() - t0}ms -> dist/`);
