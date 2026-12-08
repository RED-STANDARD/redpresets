// Headless render check: screenshots key pages (desktop + mobile), fails on console
// errors / CSP violations, and drives the lock-down tool with a sample.
// Needs playwright-core (devDependency) and a local Chrome (CHROME=/path to override).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/data.mjs';

const { chromium } = await import('playwright-core');
const OUT = path.join(ROOT, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 4199;
const server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 600));
const base = `http://localhost:${PORT}`;
const PAGES = ['/', '/tools/mcp-grafana/', '/tools/datadog-mcp/', '/tools/k8s-mcp-server-alexei-led/', '/tools/kubernetes-mcp-server/', '/category/kubernetes/', '/incidents/', '/deprecated/', '/how-we-label/', '/about/', '/terms/', '/disclosure/', '/lockdown/', '/nope/'];
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
try {
  for (const [label, vp] of [['desktop', { width: 1280, height: 900 }], ['tablet', { width: 820, height: 1180 }], ['mobile', { width: 390, height: 844 }], ['320', { width: 320, height: 700 }]]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    for (const p of PAGES) {
      const page = await ctx.newPage();
      page.on('console', m => { if (m.type() === 'error' && p !== '/nope/') problems.push(`${label} ${p}: console: ${m.text()}`); });
      page.on('pageerror', e => problems.push(`${label} ${p}: ${e.message}`));
      const res = await page.goto(base + p, { waitUntil: 'networkidle' });
      if (p !== '/nope/' && res.status() !== 200) problems.push(`${p}: HTTP ${res.status()}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) problems.push(`${label} ${p}: horizontal overflow ${overflow}px`);
      const name = (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/\//g, '_')) + `.${label}.png`;
      await page.screenshot({ path: path.join(OUT, name), fullPage: label === 'desktop' });
      await page.close();
    }
    await ctx.close();
  }
  // dark mode: a few key pages
  const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  for (const p of ['/', '/tools/mcp-grafana/', '/how-we-label/', '/lockdown/']) {
    const page = await dctx.newPage();
    page.on('pageerror', e => problems.push(`dark ${p}: ${e.message}`));
    await page.goto(base + p, { waitUntil: 'networkidle' });
    if (p === '/lockdown/') { await page.click('#samples summary'); await page.click('[data-sample=mixed]'); await page.waitForSelector('.results li'); }
    const name = (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/\//g, '_')) + '.dark.png';
    await page.screenshot({ path: path.join(OUT, name), fullPage: true });
    await page.close();
  }
  await dctx.close();
  // interactive: lock-down tool
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => problems.push(`lockdown: ${e.message}`));
  await page.goto(base + '/lockdown/', { waitUntil: 'networkidle' });
  await page.click('#samples summary'); await page.click('[data-sample=mixed]');
  await page.waitForSelector('.results li');
  const statuses = await page.$$eval('.results > li', ls => ls.map(l => l.dataset.status));
  const out = await page.textContent('#o-p0 pre');
  if (!out.includes('--disable-write')) problems.push('lockdown: grafana not locked');
  await page.click('#o-t1');
  const toml = await page.textContent('#o-p1 pre');
  if (!toml.includes('[mcp_servers.')) problems.push('lockdown: no codex toml');
  await page.screenshot({ path: path.join(OUT, 'lockdown-result.desktop.png'), fullPage: true });
  // editing after a run marks the results stale and turns off Copy/Download
  await page.type('#cfg', ' ');
  if (await page.isHidden('.stale-bar')) problems.push('lockdown: no "Input changed" bar after editing');
  if (!(await page.$eval('#out .copy', b => b.disabled))) problems.push('lockdown: Copy still enabled on stale results');
  await page.screenshot({ path: path.join(OUT, 'lockdown-stale.desktop.png') });
  await page.fill('#cfg', '{ not json');
  await page.click('#run');
  const err = await page.textContent('#out #err');
  if (!err) problems.push('lockdown: no parse error shown');
  const errTop = await page.$eval('#out #err', e => e.getBoundingClientRect().top);
  if (errTop > 900) problems.push(`lockdown: error is below the fold (${errTop}px)`);
  await page.screenshot({ path: path.join(OUT, 'lockdown-error.desktop.png') });
  await page.click('#clear');
  if (await page.inputValue('#cfg')) problems.push('lockdown: Clear did not empty the box');
  await page.click('#run');
  if (!/Nothing to check yet/.test(await page.textContent('#out'))) problems.push('lockdown: empty run does not say "Nothing to check yet"');
  await page.click('#samples summary'); await page.keyboard.press('Escape');
  if (await page.$eval('#samples', d => d.open)) problems.push('lockdown: Esc does not close the sample menu');
  // mobile: run the sample at 390px, then check overflow after the run and on every output tab
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mp = await mctx.newPage();
  mp.on('pageerror', e => problems.push(`mobile lockdown: ${e.message}`));
  await mp.goto(base + '/lockdown/', { waitUntil: 'networkidle' });
  await mp.click('#samples summary'); await mp.click('[data-sample=mixed]');
  await mp.waitForSelector('.results li');
  const wide = () => mp.evaluate(() => {
    const over = document.documentElement.scrollWidth - window.innerWidth;
    const culprit = over > 1 ? [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('pre, [role=tablist]')).slice(0, 3).map(e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').join('.') : '')) : [];
    return { over, culprit };
  });
  let w = await wide();
  if (w.over > 1) problems.push(`mobile lockdown after run: horizontal overflow ${w.over}px (${w.culprit.join(', ')})`);
  await mp.screenshot({ path: path.join(OUT, 'lockdown-result.mobile.png'), fullPage: true });
  await mp.screenshot({ path: path.join(OUT, 'lockdown-after-run.mobile.png') });
  const outTop = await mp.$eval('#out', e => e.getBoundingClientRect().top);
  if (outTop < 65) problems.push(`mobile lockdown: results start under the sticky header (${outTop}px)`);
  const tabIds = await mp.$$eval('#out [role=tab]', ts => ts.map(t => t.id));
  for (const id of tabIds) {
    await mp.click('#' + id);
    const vis = await mp.$eval('#' + id, t => { const r = t.getBoundingClientRect(), l = t.parentElement.getBoundingClientRect(); return r.right <= l.right + 1 && r.left >= l.left - 1; });
    if (!vis) problems.push(`mobile lockdown: tab ${id} is clipped after selecting it`);
    w = await wide();
    if (w.over > 1) problems.push(`mobile lockdown tab ${id}: horizontal overflow ${w.over}px (${w.culprit.join(', ')})`);
  }
  console.log('mobile lockdown tabs checked:', tabIds.length);
  await mctx.close();
  // home: chip filter + search + empty state
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.click('[data-filter="preset:none"]');
  const noneCount = await page.textContent('[data-filter-count]');
  await page.fill('#q', 'zzzz-nothing');
  if (await page.isHidden('[data-filter-empty]')) problems.push('home: empty state not shown');
  if ((await page.textContent('[data-filter-clear]')) !== 'Clear search and filters') problems.push('home: empty state button does not say "Clear search and filters"');
  await page.click('[data-filter-clear]');
  const allCount = await page.textContent('[data-filter-count]');
  await page.fill('#q', 'grafana/mcp-grafana');
  const pkgRows = await page.$$eval('.tile:not([hidden])', r => r.length);
  if (pkgRows < 1) problems.push('home: search by image name found nothing');
  console.log('filter:', noneCount, '/', allCount, '/ image search rows:', pkgRows);
  // sort is kept in the URL and restored on load
  await page.fill('#q', '');
  await page.selectOption('#tool-sort', 'risk-desc');
  if (!page.url().includes('sort=risk-desc')) problems.push(`home: sort not in URL (${page.url()})`);
  await page.goto(base + '/?sort=name-desc', { waitUntil: 'networkidle' });
  if ((await page.inputValue('#tool-sort')) !== 'name-desc') problems.push('home: ?sort=name-desc not restored');
  const firstName = await page.$eval('.tile .tile-name', e => e.textContent);
  if (!/^VictoriaMetrics/.test(firstName)) problems.push(`home: name-desc order wrong, first is ${firstName}`);
  await page.close();
  // mobile table rows as cards, and tablet lock-down after a run
  for (const [label, vp] of [['mobile', { width: 390, height: 844 }], ['tablet', { width: 820, height: 1180 }]]) {
    const c = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    const pg = await c.newPage();
    await pg.goto(base + '/', { waitUntil: 'networkidle' });
    await (await pg.$('.tiles')).screenshot({ path: path.join(OUT, `home-tiles.${label}.png`) });
    await pg.goto(base + '/lockdown/', { waitUntil: 'networkidle' });
    await pg.click('#samples summary'); await pg.click('[data-sample=mixed]');
    await pg.waitForSelector('.results li');
    await pg.screenshot({ path: path.join(OUT, `lockdown-result-viewport.${label}.png`) });
    if (label === 'tablet') await pg.screenshot({ path: path.join(OUT, 'lockdown-result.tablet.png'), fullPage: true });
    await c.close();
  }
  // no JS: every tab panel is visible on a tool page
  const njs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const np = await njs.newPage();
  await np.goto(base + '/tools/mcp-grafana/');
  const hiddenPanels = await np.$$eval('[role=tabpanel]', ps => ps.filter(p => p.hidden || getComputedStyle(p).display === 'none').length);
  if (hiddenPanels) problems.push(`no-JS: ${hiddenPanels} tab panels hidden`);
  await njs.close();
  console.log('lockdown statuses:', statuses.join(', '));
  console.log('parse error shown:', err);
} finally {
  await browser.close();
  server.kill();
}
console.log(`screenshots -> ${path.relative(ROOT, OUT)}/`);
if (problems.length) { console.error('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
console.log('no console errors, no horizontal overflow');
