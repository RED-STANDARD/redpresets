// Data + output checks. Run after build: node scripts/build.mjs && node scripts/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';

const errs = [];
const err = m => errs.push(m);
const { tools, categories, incidents, site } = loadData();
const slugs = new Set(tools.map(t => t.slug));
const cats = new Set(categories.map(c => c.slug));
const CLASSES = ['read', 'write', 'destructive', 'unknown'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

for (const t of tools) {
  const w = m => err(`tool ${t.slug}: ${m}`);
  for (const k of ['slug', 'name', 'summary', 'categories', 'vendor', 'source', 'labels', 'readonly', 'credential_layer', 'sources', 'tested', 'last_checked']) if (t[k] == null) w(`missing ${k}`);
  if (!t.categories?.every(c => cats.has(c))) w('unknown category');
  if (!CLASSES.includes(t.labels.default_class)) w('bad default_class');
  if (t.labels.preset_class !== null && !CLASSES.includes(t.labels.preset_class)) w('bad preset_class');
  if (t.labels.verified !== true && t.labels.provisional !== true) w('unverified label must be provisional');
  if (t.tested.status !== 'unverified' && !t.tested.tested_on) w('tested without tested_on date');
  if (!t.sources.length) w('no sources');
  for (const s of t.sources) { if (!/^https:\/\//.test(s.url)) w(`source not https: ${s.url}`); if (!DATE.test(s.checked)) w('source missing checked date'); }
  if (['deprecated', 'archived'].includes(t.status) && !t.superseded_by) w('deprecated without replacement');
  if (t.superseded_by?.url.startsWith('/tools/') && !slugs.has(t.superseded_by.url.split('/')[2])) w('superseded_by points to missing tool');
  if (t.affiliate && t.affiliate.url) w('affiliate link set — needs owner approval and disclosure review');
}
for (const i of incidents) {
  if (!i.sources?.length) err(`incident ${i.slug}: no sources`);
  for (const s of i.related_tools) if (!slugs.has(s)) err(`incident ${i.slug}: unknown tool ${s}`);
}

// output
const DIST = path.join(ROOT, 'dist');
if (!fs.existsSync(DIST)) { err('dist/ missing — run the build first'); }
else {
  const html = [];
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : p.endsWith('.html') && html.push(p); } };
  walk(DIST);
  const exists = href => {
    const p = href.split('#')[0].split('?')[0];
    const f = path.join(DIST, p);
    return fs.existsSync(f) && (fs.statSync(f).isFile() || fs.existsSync(path.join(f, 'index.html')));
  };
  const ids = new Map();
  for (const f of html) {
    const s = fs.readFileSync(f, 'utf8');
    ids.set('/' + path.relative(DIST, f).replace(/index\.html$/, ''), new Set([...s.matchAll(/ id="([^"]+)"/g)].map(m => m[1])));
  }
  for (const f of html) {
    const rel = '/' + path.relative(DIST, f);
    const s = fs.readFileSync(f, 'utf8');
    if (!/<title>[^<]{5,}<\/title>/.test(s)) err(`${rel}: no title`);
    const desc = s.match(/<meta name="description" content="([^"]*)"/);
    if (!desc || desc[1].length < 30) err(`${rel}: weak meta description`);
    if (!s.includes('rel="canonical"')) err(`${rel}: no canonical`);
    if ((s.match(/<h1[ >]/g) || []).length !== 1) err(`${rel}: expected exactly one h1`);
    if (/<script(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>/.test(s)) err(`${rel}: inline script (blocked by CSP)`);
    if (/ style="/.test(s)) err(`${rel}: inline style (blocked by CSP)`);
    for (const m of s.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) { try { JSON.parse(m[1]); } catch { err(`${rel}: bad JSON-LD`); } }
    for (const m of s.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
      const href = m[1];
      if (!exists(href)) { err(`${rel}: broken link ${href}`); continue; }
      const [p, hash] = href.split('#');
      if (hash && !(ids.get(p || '/')?.has(hash))) err(`${rel}: missing anchor ${href}`);
    }
    if (rel.startsWith('/tools/') && !s.includes('provisional')) err(`${rel}: no provisional note`);
    if (rel.startsWith('/tools/') && s.includes('class="tabs"') && !s.includes('Unverified')) err(`${rel}: preset without unverified label`);
  }
  const sm = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(site.url, ''));
  for (const l of locs) if (!exists(l)) err(`sitemap: ${l} does not exist`);
  console.log(`checked ${tools.length} tools, ${incidents.length} incidents, ${html.length} html files, ${locs.length} sitemap urls`);
}
if (errs.length) { console.error(errs.join('\n')); process.exit(1); }
console.log('validate: OK');
