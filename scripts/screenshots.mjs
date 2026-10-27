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
const PAGES = ['/', '/tools/mcp-grafana/', '/tools/datadog-mcp/', '/tools/k8s-mcp-server-alexei-led/', '/category/kubernetes/', '/incidents/', '/deprecated/', '/how-we-label/', '/about/', '/newsletter/', '/lockdown/', '/nope/'];
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
try {
  for (const [label, vp] of [['desktop', { width: 1280, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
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
    if (p === '/lockdown/') { await page.click('[data-sample=mixed]'); await page.waitForSelector('.results li'); }
    const name = (p === '/' ? 'home' : p.replace(/^\/|\/$/g, '').replace(/\//g, '_')) + '.dark.png';
    await page.screenshot({ path: path.join(OUT, name), fullPage: true });
    await page.close();
  }
  await dctx.close();
  // interactive: lock-down tool
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  page.on('pageerror', e => problems.push(`lockdown: ${e.message}`));
  await page.goto(base + '/lockdown/', { waitUntil: 'networkidle' });
  await page.click('[data-sample=mixed]');
  await page.waitForSelector('.results li');
  const statuses = await page.$$eval('.results > li', ls => ls.map(l => l.dataset.status));
  const out = await page.textContent('#o-p0 pre');
  if (!out.includes('--disable-write')) problems.push('lockdown: grafana not locked');
  await page.click('#o-t1');
  const toml = await page.textContent('#o-p1 pre');
  if (!toml.includes('[mcp_servers.')) problems.push('lockdown: no codex toml');
  await page.screenshot({ path: path.join(OUT, 'lockdown-result.desktop.png'), fullPage: true });
  await page.fill('#cfg', '{ not json');
  await page.click('#run');
  const err = await page.textContent('#err');
  if (!err) problems.push('lockdown: no parse error shown');
  // newsletter placeholder never navigates
  await page.goto(base + '/newsletter/');
  await page.fill('input[type=email]', 'test@example.com');
  await page.click('form button[type=submit]');
  if (!page.url().endsWith('/newsletter/')) problems.push('newsletter form navigated');
  console.log('lockdown statuses:', statuses.join(', '));
  console.log('parse error shown:', err);
} finally {
  await browser.close();
  server.kill();
}
console.log(`screenshots -> ${path.relative(ROOT, OUT)}/`);
if (problems.length) { console.error('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
console.log('no console errors, no horizontal overflow');
