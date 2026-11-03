// Layout: no page scrolls sideways on a phone. Builds dist/, serves it, and measures every
// page at 320 and 390 px in a headless Chrome. Skipped when Chrome or playwright-core is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT } from '../src/data.mjs';

const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
let chromium = null;
try { ({ chromium } = await import('playwright-core')); } catch {}
const skip = !chromium || !fs.existsSync(CHROME) ? 'needs playwright-core and Chrome' : false;

function pages() {
  const dist = path.join(ROOT, 'dist'), out = [];
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f === 'index.html') out.push('/' + path.relative(dist, d).split(path.sep).join('/') + (d === dist ? '' : '/')); } };
  walk(dist);
  return [...out.map(p => p.replace('//', '/')), '/nope/'];
}

test('no page is wider than the viewport at 320 and 390 px', { skip, timeout: 120000 }, async () => {
  assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts/build.mjs')]).status, 0);
  const PORT = 4300 + (process.pid % 500);
  const server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 500));
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const wide = [];
  try {
    for (const width of [320, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await ctx.newPage();
      for (const p of pages()) {
        await page.goto(`http://localhost:${PORT}${p}`, { waitUntil: 'load' });
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (over > 0) wide.push(`${p} at ${width}px: ${over}px too wide`);
      }
      // Open states: the sample menu and a finished run on the lock-down page.
      await page.goto(`http://localhost:${PORT}/lockdown/`, { waitUntil: 'load' });
      await page.click('#samples summary');
      let over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) wide.push(`/lockdown/ menu open at ${width}px: ${over}px too wide`);
      await page.click('[data-sample=mixed]');
      await page.waitForSelector('.results li');
      over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) wide.push(`/lockdown/ after a run at ${width}px: ${over}px too wide`);
      await ctx.close();
    }
  } finally { await browser.close(); server.kill(); }
  assert.deepEqual(wide, []);
});
