// Static site build: data/*.json -> dist/
import fs from 'node:fs';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';
import { layout } from '../src/layout.mjs';
import * as P from '../src/pages.mjs';
import { buildPreset } from '../src/presets.mjs';
import { rulesFromTools } from '../src/assets/lockdown.js';
import { fmtDate } from '../src/html.mjs';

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
  const html = layout({ site: d.site, ...page });
  const file = page.path.endsWith('.html') ? page.path : page.path + 'index.html';
  const out = path.join(DIST, file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
  if (!page.noindex) pages.push(page.path);
}

emit(P.home(d));
for (const t of d.tools) emit(P.toolPage(d, t, buildPreset(t, rules)));
for (const c of d.categories) emit(P.categoryPage(d, c));
for (const f of ['deprecatedPage', 'incidentsPage', 'methodPage', 'aboutPage', 'newsletterPage', 'lockdownPage', 'notFound']) emit(P[f](d));

// assets
const assets = path.join(DIST, 'assets');
fs.mkdirSync(assets, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'src/assets'))) fs.copyFileSync(path.join(ROOT, 'src/assets', f), path.join(assets, f));
fs.writeFileSync(path.join(assets, 'rules.json'), JSON.stringify({ generated: d.site.data_checked, rules }));
for (const f of fs.readdirSync(path.join(ROOT, 'test/samples'))) fs.copyFileSync(path.join(ROOT, 'test/samples', f), path.join(assets, 'sample-' + f));

fs.writeFileSync(path.join(DIST, 'favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 2 4 7v8c0 7.2 5 13.2 12 15 7-1.8 12-7.8 12-15V7z" fill="#0f7a3d"/><path d="m10 16 4.2 4.2L22.5 12" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`);
fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${d.site.url}/sitemap.xml\n`);
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(p => `  <url><loc>${d.site.url}${p}</loc><lastmod>${d.site.data_checked}</lastmod></url>`).join('\n')}\n</urlset>\n`);
// Cloudflare Pages: security headers (CSP is also in a meta tag)
fs.writeFileSync(path.join(DIST, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n\n/assets/*\n  Cache-Control: public, max-age=3600\n`);

console.log(`built ${pages.length} pages + 404 in ${Date.now() - t0}ms -> dist/`);
