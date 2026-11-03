// check-live against a local stand-in for the deployed site: clean pages pass, and the edge
// changes the deployment review reproduced (single-quoted or inline scripts, cookies, a CSP that
// drifted from src/csp.mjs, a dead host) are FAIL lines rather than passes or stack traces.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { loadData, ROOT } from '../src/data.mjs';
import { layout } from '../src/layout.mjs';
import { home, lockdownPage, toolPage } from '../src/pages.mjs';
import { HEADER_CSP } from '../src/csp.mjs';
import { buildPreset } from '../src/presets.mjs';
import { rulesFromTools } from '../src/assets/lockdown.js';

const d = loadData();
const render = page => layout({ site: d.site, ...page });
const grafana = d.tools.find(t => t.slug === 'mcp-grafana');
const PAGES = { '/': render(home(d)), '/lockdown/': render(lockdownPage(d)), '/tools/mcp-grafana/': render(toolPage(d, grafana, buildPreset(grafana, rulesFromTools(d.tools), { date: d.site.data_checked }))) };
const HEADERS = {
  'content-security-policy': HEADER_CSP, 'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin', 'permissions-policy': 'camera=()'
};

function serve(tweak = {}) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = req.url.split('?')[0];
      const h = { ...HEADERS, 'content-type': 'text/html', ...(tweak.headers || {}) };
      if (p === '/lockdown/') h['cache-control'] = 'public, max-age=0, must-revalidate, no-transform';
      if (tweak.cookie) h['set-cookie'] = '__cf_bm=x; Path=/';
      if (PAGES[p]) { res.writeHead(200, h); return res.end(tweak.html ? tweak.html(PAGES[p]) : PAGES[p]); }
      if (p === '/.well-known/security.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`Expires: ${new Date(Date.now() + 200 * 864e5).toISOString()}\n`); }
      if (p === '/assets/rules.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); }
      res.writeHead(404); res.end();
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}
const run = base => new Promise(resolve => execFile(process.execPath, [path.join(ROOT, 'scripts/check-live.mjs'), base], (e, out, errOut) => resolve({ code: e ? e.code : 0, out, err: errOut })));
async function check(tweak) {
  const srv = await serve(tweak);
  try { return await run(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}

test('check-live: clean site passes', async () => {
  const r = await check();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /check-live: OK/);
});
test('check-live: single-quoted injected script fails', async () => {
  const r = await check({ html: h => h.replace('</body>', "<script src='/cdn-cgi/challenge-platform/x.js'></script></body>") });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/lockdown\/ scripts are only/);
});
test('check-live: inline script fails', async () => {
  const r = await check({ html: h => h.replace('</body>', '<script>(function(){window.__CF$cv$params={}})()</script></body>') });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/lockdown\/ has no inline scripts/);
});
test('check-live: Set-Cookie fails', async () => {
  const r = await check({ cookie: true });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/ sets no cookies \(got __cf_bm\)/);
});
test('check-live: CSP must equal src/csp.mjs', async () => {
  const r = await check({ headers: { 'content-security-policy': HEADER_CSP.replace("script-src 'self'", "script-src 'self' https://static.cloudflareinsights.com") } });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL CSP header equals src\/csp\.mjs/);
});
test('check-live: a dead host is a FAIL line, not a stack trace', async () => {
  const srv = await serve(); const port = srv.address().port; srv.close();
  await new Promise(r => setTimeout(r, 50));
  const r = await run(`http://127.0.0.1:${port}`);
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/: request failed \(ECONNREFUSED\)/);
  assert.doesNotMatch(r.err, /at .*\.mjs:\d+/);
});
test('check-live: a third-party script on / fails (same-origin allow-list on every page)', async () => {
  const r = await check({ html: h => h.includes('class="hero') ? h.replace('</body>', '<script type="module" src="https://evil.example/x.js"></script></body>') : h });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/ only loads scripts from \/assets\/ \(got https:\/\/evil\.example\/x\.js\)/);
});
test('check-live: an unclosed <script> fails', async () => {
  const r = await check({ html: h => h.replace(/<\/body>[\s\S]*$/, '<script src="https://evil.example/x.js">') });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/lockdown\/ has no unclosed <script> tags/);
});
test('check-live: an inline on* handler fails', async () => {
  const r = await check({ html: h => h.replace('</body>', '<img src="/x.png" alt="" onerror="alert(1)"></body>') });
  assert.equal(r.code, 1); assert.match(r.out, /FAIL \/tools\/mcp-grafana\/ has no inline event handlers \(found onerror\)/);
});
test('check-live: a /lockdown/ CSP that drifted fails', async () => {
  const srv = await serve();
  // Re-serve with a looser CSP only on /lockdown/.
  srv.removeAllListeners('request');
  srv.on('request', (req, res) => {
    const p = req.url.split('?')[0];
    const h = { ...HEADERS, 'content-type': 'text/html' };
    if (p === '/lockdown/') Object.assign(h, { 'cache-control': 'no-transform', 'content-security-policy': HEADER_CSP.replace("connect-src 'self'", 'connect-src *') });
    if (PAGES[p]) { res.writeHead(200, h); return res.end(PAGES[p]); }
    if (p === '/.well-known/security.txt') { res.writeHead(200); return res.end(`Expires: ${new Date(Date.now() + 200 * 864e5).toISOString()}\n`); }
    if (p === '/assets/rules.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); }
    res.writeHead(404); res.end();
  });
  try {
    const r = await run(`http://127.0.0.1:${srv.address().port}`);
    assert.equal(r.code, 1); assert.match(r.out, /FAIL \/lockdown\/ CSP header equals/);
  } finally { srv.close(); }
});
