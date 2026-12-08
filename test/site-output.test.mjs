// Rendered pages: what /lockdown/ loads, incident correction paths, CVE search.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';
import { layout } from '../src/layout.mjs';
import { lockdownPage, incidentsPage, home } from '../src/pages.mjs';
import { searchText } from '../src/components.mjs';

const d = loadData();
const render = page => layout({ site: d.site, ...page });
const ASSETS = path.join(ROOT, 'src/assets');

test('/lockdown/ loads only site.js and the lock-down module, and the module imports only same-origin files', () => {
  const html = render(lockdownPage(d));
  const srcs = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]).filter(a => !/type="application\/ld\+json"/.test(a));
  assert.deepEqual(srcs.map(a => a.match(/src="([^"]+)"/)?.[1]).sort(), ['/assets/lockdown-ui.js', '/assets/site.js']);
  assert.ok(!/<script>(?!<\/script>)/.test(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')), 'no inline script');
  for (const [tag] of html.matchAll(/<(?:img|iframe|source|link\b(?=[^>]*rel="(?:stylesheet|preload|modulepreload|icon|manifest)"))[^>]*>/g))
    assert.ok(!/(src|href)="(https?:)?\/\//.test(tag), `off-site subresource: ${tag}`);
  // walk the module graph
  const seen = new Set(); const queue = ['lockdown-ui.js'];
  while (queue.length) {
    const f = queue.shift(); if (seen.has(f)) continue; seen.add(f);
    const src = fs.readFileSync(path.join(ASSETS, f), 'utf8');
    for (const [, spec] of src.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/g)) {
      assert.match(spec, /^\.\/[\w-]+\.js$/, `${f} imports ${spec}`);
      queue.push(spec.slice(2));
    }
    assert.ok(!/fetch\(\s*['"`](https?:)?\/\/|sendBeacon|WebSocket|EventSource|XMLHttpRequest/.test(src), `${f} only fetches its own files`);
  }
  assert.deepEqual([...seen].sort(), ['highlight.js', 'lockdown-ui.js', 'lockdown.js']);
});

test('every incident has its own correction link, and updates render as dated lines', () => {
  const html = incidentsPage(d).body;
  for (const i of d.incidents) {
    const art = html.slice(html.indexOf(`id="${i.slug}"`)).split('</article>')[0];
    assert.ok(art.includes(`mailto:${'corrections@'}`) && art.includes(encodeURIComponent(`Incident: ${i.title}`)), `${i.slug} correction link`);
  }
  const withUpdate = { ...d, incidents: [{ ...d.incidents[0], updates: [{ date: '2026-11-01', note: 'Added the vendor statement.' }] }] };
  assert.match(incidentsPage(withUpdate).body, /Updated Nov 1, 2026:<\/strong> Added the vendor statement\./);
});

test('the home page links the newest incident that involves a listed tool; the CVE id finds the tool', () => {
  const live = d.tools.filter(t => t.status !== 'deprecated' && t.status !== 'archived');
  const latest = [...d.incidents].sort((a, b) => b.date.localeCompare(a.date)).find(i => i.related_tools?.some(s => live.some(t => t.slug === s)));
  const body = home(d).body;
  assert.ok(latest && body.includes(`href="/incidents/#${latest.slug}"`), 'latest incident linked');
  // a CVE id in the data still finds the tool it names through the filter text
  const cve = d.incidents.filter(i => i.slug.startsWith('cve-') && i.related_tools?.length).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (cve) {
    const id = cve.slug.match(/cve-\d{4}-\d+/)[0].toUpperCase();
    for (const s of cve.related_tools) assert.ok(searchText(d.tools.find(t => t.slug === s), d.categories).includes(id.toLowerCase()));
  }
});
