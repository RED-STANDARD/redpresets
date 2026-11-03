// Data + output checks. Run after build: node scripts/build.mjs && node scripts/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';
import { parseCsp } from '../src/csp.mjs';

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const errs = [];
const err = m => errs.push(m);
const { tools, categories, incidents, site } = loadData();
const slugs = new Set(tools.map(t => t.slug));
const cats = new Set(categories.map(c => c.slug));
const CLASSES = ['read', 'write', 'destructive', 'unknown'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD (2026-11-31 is not). */
const realDate = s => DATE.test(String(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const FORM_TYPES = ['npm', 'pypi', 'oci', 'exe'];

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
  for (const txt of [...(t.gotchas || []), t.readonly?.summary || '', t.credential_layer || '']) {
    const bare = txt.replace(/`[^`]*`/g, '').match(/(^|\s)--?[a-z][\w-]+|\b[a-z]+_[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b/);
    if (bare) w(`flag/identifier "${bare[0].trim()}" needs backticks: ${txt.slice(0, 60)}`);
  }
  const newest = t.sources.map(s => s.checked).sort().at(-1);
  if (newest > t.last_checked) w(`last_checked ${t.last_checked} is older than a source checked ${newest}`);
  if (t.last_checked > site.data_checked) w(`last_checked ${t.last_checked} is newer than site data_checked ${site.data_checked}`);
  for (const a of t.alternatives || []) if (!slugs.has(a) || a === t.slug) w(`alternative ${a} is not another tool`);
  if (t.affiliate && t.affiliate.url) w('affiliate link set — needs owner approval and disclosure review');
  // registry identity: every package, image and command the engine trusts names its evidence
  const ld = t.lockdown;
  if (ld) {
    const id = ld.identity;
    if (!id) w('lockdown.identity missing');
    else {
      if (!realDate(id.verified)) w(`identity.verified ${id.verified} is not a real date`);
      if (!/^https:\/\//.test(id.source_repo || '')) w('identity.source_repo must be an https URL');
      const seen = new Set();
      for (const f of id.forms || []) {
        if (!FORM_TYPES.includes(f.type)) w(`identity form type ${f.type}`);
        if (!f.name || f.name !== f.name.trim() || /[^\x21-\x7e]/.test(f.name)) w(`identity form name ${JSON.stringify(f.name)}`);
        if (!f.evidence?.trim()) w(`identity ${f.type}:${f.name} has no evidence`);
        if (f.type === 'oci' && !/^[a-z0-9.-]+\.[a-z]+\/[a-z0-9._/-]+$/.test(f.name)) w(`identity image ${f.name} must be registry/namespace/repo, lowercase`);
        if (f.type === 'exe' && f.name.includes('/') && !f.name.startsWith('/')) w(`identity exe ${f.name}: a bare name or an absolute path`);
        if ((f.type === 'npm' || f.type === 'pypi') && f.bins && !f.bins.length) w(`identity ${f.type}:${f.name} has an empty bins list`);
        const k = f.type + ':' + f.name;
        if (seen.has(k)) w(`identity ${k} listed twice`); seen.add(k);
      }
    }
    for (const k of ['packages', 'bins', 'images']) if (ld.ids && k in ld.ids) w(`lockdown.ids.${k} is gone: list it in lockdown.identity.forms with evidence`);
  }
}
if (tools.length && tools.map(t => t.last_checked).sort().at(-1) !== site.data_checked) err(`site data_checked ${site.data_checked} should equal the newest tool last_checked`);
for (const i of incidents) {
  if (!i.sources?.length) err(`incident ${i.slug}: no sources`);
  for (const s of i.related_tools) if (!slugs.has(s)) err(`incident ${i.slug}: unknown tool ${s}`);
  for (const u of i.updates || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(u.date) || u.date > site.data_checked) err(`incident ${i.slug}: update date ${u.date} must be YYYY-MM-DD and not after data_checked`);
    if (!u.note?.trim()) err(`incident ${i.slug}: update on ${u.date} needs a note saying what changed`);
  }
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
  // headers: the meta CSP must match the header CSP on every directive they share
  const headers = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  const headerCsp = parseCsp(headers.match(/Content-Security-Policy: (.+)/)?.[1] || '');
  if (!headerCsp['default-src']) err('_headers: no Content-Security-Policy');
  if (!headerCsp['frame-ancestors']) err('_headers: CSP without frame-ancestors');
  for (const h of ['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'X-Frame-Options', 'Cross-Origin-Opener-Policy', 'Permissions-Policy']) if (!headers.includes(h + ':')) err(`_headers: missing ${h}`);
  if (/max-age=(?!0\b)\d+(?!; includeSubDomains)/.test(headers.replace(/Strict-Transport-Security: max-age=\d+; includeSubDomains/, ''))) err('_headers: unexpected Cache-Control max-age (asset names are not hashed)');
  if (!/https:\/\/:project\.pages\.dev\/\*\n  X-Robots-Tag: noindex/.test(headers)) err('_headers: preview deployments are not noindex');

  // security.txt: Expires in the future, at most a year out (RFC 9116), and warn under 30 days
  const sec = path.join(DIST, '.well-known/security.txt');
  if (!fs.existsSync(sec)) err('security.txt missing');
  else {
    const t = fs.readFileSync(sec, 'utf8');
    const exp = new Date(t.match(/^Expires: (.+)$/m)?.[1]);
    const days = (exp - Date.now()) / 864e5;
    if (!(days > 30)) err(`security.txt Expires ${isNaN(days) ? 'missing' : 'is less than 30 days away'}: rebuild`);
    if (days > 366) err('security.txt Expires is more than a year away');
    if (!/^Contact: mailto:/m.test(t) || !/^Canonical: /m.test(t) || !/^Policy: /m.test(t)) err('security.txt: missing Contact, Canonical or Policy');
  }
  for (const f of ['LICENSE.txt', 'LICENSE-DATA.txt', 'fonts/LICENSE-Inter.txt', 'fonts/LICENSE-JetBrainsMono.txt']) if (!fs.existsSync(path.join(DIST, f))) err(`missing /${f}`);

  for (const f of html) {
    const rel = '/' + path.relative(DIST, f);
    const s = fs.readFileSync(f, 'utf8');
    const title = s.match(/<title>([^<]*)<\/title>/)?.[1];
    if (!title || title.length < 5) err(`${rel}: no title`);
    else if (decode(title).length > 65) err(`${rel}: title ${decode(title).length} chars (max 65): ${decode(title)}`);
    const desc = s.match(/<meta name="description" content="([^"]*)"/);
    if (!desc || desc[1].length < 30) err(`${rel}: weak meta description`);
    else if (decode(desc[1]).length > 155) err(`${rel}: description ${decode(desc[1]).length} chars (max 155)`);
    const meta = s.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
    if (!meta) err(`${rel}: no meta CSP`);
    else {
      const m = parseCsp(decode(meta[1]));
      for (const k of Object.keys(m)) if (k in headerCsp && headerCsp[k] !== m[k]) err(`${rel}: meta CSP ${k} "${m[k]}" differs from header "${headerCsp[k]}"`);
      for (const k of Object.keys(headerCsp)) if (!(k in m) && k !== 'frame-ancestors') err(`${rel}: meta CSP lacks ${k}`);
    }
    if (rel === '/lockdown/index.html') {
      const scripts = [...s.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(x => x[1]).sort();
      if (scripts.join() !== ['/assets/lockdown-ui.js', '/assets/site.js'].join()) err(`/lockdown/: unexpected scripts ${scripts.join(', ')}`);
    }
    for (const m of s.matchAll(/<meta (?:property="og:image"|name="twitter:image") content="([^"]+)"/g)) if (!exists(m[1].replace(site.url, ''))) err(`${rel}: missing OG image ${m[1]}`);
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
  // public data download
  const tj = path.join(DIST, 'data/tools.json');
  if (!fs.existsSync(tj)) err('data/tools.json missing');
  else {
    const j = JSON.parse(fs.readFileSync(tj, 'utf8'));
    if (j.license !== 'CC-BY-4.0' || j.tools?.length !== tools.length) err('data/tools.json: wrong license or tool count');
    if (j.tools?.some(t => 'lockdown' in t || 'base_config' in t)) err('data/tools.json: leaks internal fields');
  }
  if (!exists('/LICENSE-SNIPPETS.txt')) err('LICENSE-SNIPPETS.txt missing');
  const sm = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace(site.url, ''));
  for (const l of locs) if (!exists(l)) err(`sitemap: ${l} does not exist`);
  console.log(`checked ${tools.length} tools, ${incidents.length} incidents, ${html.length} html files, ${locs.length} sitemap urls`);
}
// Launch switches (data/site.json "launch"). Warnings until launch; LAUNCH=1 makes them errors.
const launchTodo = [];
if (site.launch?.email_live !== true) launchTodo.push('launch.email_live is false: hello@, security@ and corrections@ must deliver first');
if (!site.launch?.governing_law) launchTodo.push('launch.governing_law is empty: the owner picks the state/country for the Terms');
if (!site.owner?.organization) launchTodo.push('owner.organization is empty: /about/ needs to say who makes the site');
if (!/^\d{4}-\d{2}-\d{2}$/.test(site.terms_updated || '')) err('site.terms_updated must be a YYYY-MM-DD date (the Terms "Last updated" line)');
else if (site.terms_updated > new Date().toISOString().slice(0, 10)) err(`site.terms_updated ${site.terms_updated} is in the future`);
// email_live is visible: a footer notice and a security.txt comment while it's false, neither once it's true.
if (fs.existsSync(path.join(DIST, 'index.html'))) {
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const sec = fs.readFileSync(path.join(DIST, '.well-known/security.txt'), 'utf8');
  const shown = home.includes('data-email-soon') && /^# Not live yet/m.test(sec);
  if (site.launch?.email_live === true ? home.includes('data-email-soon') || /^# Not live yet/m.test(sec) : !shown) err('email_live: the "not live yet" notice does not match launch.email_live (rebuild?)');
  const hdr = fs.readFileSync(path.join(DIST, '_headers'), 'utf8');
  if (!/^\/lockdown\/\*\n\s+Cache-Control:[^\n]*no-transform/m.test(hdr)) err('_headers: /lockdown/* needs Cache-Control no-transform');
}
// LAUNCH=1, true or yes turns the launch switches into errors. Anything else that isn't "off" is a typo.
const L = (process.env.LAUNCH || '').trim();
const launching = /^(1|true|yes|on)$/i.test(L);
if (L && !launching && !/^(0|false|no|off)$/i.test(L)) err(`LAUNCH=${L} is not understood: use LAUNCH=1`);
for (const m of launchTodo) (launching ? err : console.warn)(`launch: ${m}`);
if (errs.length) { console.error(errs.join('\n')); process.exit(1); }
console.log('validate: OK');
