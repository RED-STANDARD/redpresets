// Read-only checks against a deployed copy of the site. Only GET requests.
//   node scripts/check-live.mjs https://redpresets.dev
//   node scripts/check-live.mjs https://redpresets-xyz.pages.dev --preview   (expects noindex)
//   node scripts/check-live.mjs https://redpresets.dev --www                 (also checks the www redirect)
// Catches what the edge can change after deploy: missing headers, injected scripts (analytics beacon,
// email obfuscation, Bot Fight Mode JS), cookies, rewritten mailto links, an expired security.txt.
import { HEADER_CSP, parseCsp } from '../src/csp.mjs';

const [base0, ...flags] = process.argv.slice(2);
if (!base0) { console.error('usage: node scripts/check-live.mjs <base-url> [--preview] [--www]'); process.exit(2); }
const base = base0.replace(/\/$/, '');
const preview = flags.includes('--preview');
let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
// A network error (DNS, TLS, refused) is a FAIL line, not a stack trace.
const get = async (p, opts = {}) => {
  try { return await fetch(base + p, { redirect: 'manual', ...opts }); }
  catch (e) {
    ok(false, `${p}: request failed (${e.cause?.code || e.cause?.message || e.message})`);
    return new Response('', { status: 599 });
  }
};
// Every <script> tag, whatever the quoting, and whether it has a src or not.
const scriptTags = html => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(m => {
  const src = m[1].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const type = m[1].match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return { src: src ? src[1] ?? src[2] ?? src[3] : null, type: type ? (type[1] ?? type[2] ?? type[3]).toLowerCase() : '', inline: m[2].trim() };
});
const sameCsp = (a, b) => { const x = parseCsp(a), y = parseCsp(b); return JSON.stringify(Object.keys(x).sort().map(k => [k, x[k]])) === JSON.stringify(Object.keys(y).sort().map(k => [k, y[k]])); };

const home = await get('/');
ok(home.status === 200, `/ returns 200 (got ${home.status})`);
const h = k => home.headers.get(k) || '';
ok(sameCsp(h('content-security-policy'), HEADER_CSP), `CSP header equals src/csp.mjs${sameCsp(h('content-security-policy'), HEADER_CSP) ? '' : ` (got "${h('content-security-policy')}")`}`);
for (const k of ['strict-transport-security', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy']) ok(h(k), `header ${k}`);
ok(h('x-content-type-options') === 'nosniff', 'x-content-type-options: nosniff');
ok(h('x-frame-options').toUpperCase() === 'DENY', 'x-frame-options: DENY');
ok(preview ? /noindex/.test(h('x-robots-tag')) : !/noindex/.test(h('x-robots-tag')), preview ? 'preview is noindex' : 'production is indexable');

const homeHtml = await home.text();
const lock = await get('/lockdown/');
const html = await lock.text();
const tool = await get('/tools/mcp-grafana/');
const toolHtml = await tool.text();
ok(tool.status === 200, `/tools/mcp-grafana/ returns 200 (got ${tool.status})`);
const tags = scriptTags(html);
const scripts = tags.map(t => t.src).filter(Boolean).sort();
ok(JSON.stringify(scripts) === JSON.stringify(['/assets/lockdown-ui.js', '/assets/site.js']), `/lockdown/ scripts are only site.js and lockdown-ui.js (got ${scripts.join(', ') || 'none'})`);
// Inline scripts: only the JSON-LD data blocks the build writes.
for (const [name, page] of [['/', homeHtml], ['/lockdown/', html], ['/tools/mcp-grafana/', toolHtml]]) {
  const bad = scriptTags(page).filter(t => !t.src && t.type !== 'application/ld+json');
  ok(!bad.length, `${name} has no inline scripts${bad.length ? ` (found ${bad.length}: ${bad[0].inline.slice(0, 60)}…)` : ''}`);
  ok(!/cdn-cgi|cloudflareinsights|beacon\.min\.js/i.test(page), `${name} has no injected edge scripts or beacons`);
}
ok(!/email-protection|__cf_email__/.test(homeHtml + html + toolHtml), 'mailto links are not rewritten (email obfuscation off)');
// "The site sets no cookies" (Bot Fight Mode / JS detections set cf_clearance, __cf_bm).
for (const [name, r] of [['/', home], ['/lockdown/', lock], ['/tools/mcp-grafana/', tool]]) {
  const c = r.headers.getSetCookie?.() || (r.headers.get('set-cookie') ? [r.headers.get('set-cookie')] : []);
  ok(!c.length, `${name} sets no cookies${c.length ? ` (got ${c.map(x => x.split('=')[0]).join(', ')})` : ''}`);
}
ok(/no-transform/.test(lock.headers.get('cache-control') || ''), `/lockdown/ Cache-Control has no-transform (got ${lock.headers.get('cache-control') || 'none'})`);
const sec = await get('/.well-known/security.txt');
const exp = (await sec.text()).match(/^Expires:\s*(\S+)/m)?.[1];
const days = exp ? (Date.parse(exp) - Date.now()) / 864e5 : -1;
ok(sec.status === 200 && days > 30, `security.txt Expires ${exp || 'missing'} (${Math.floor(days)} days left; redeploy before 30)`);

const nf = await get('/definitely-not-a-page/');
ok(nf.status === 404, `unknown path returns 404 (got ${nf.status})`);
const rules = await get('/assets/rules.json');
ok(rules.status === 200 && /json/.test(rules.headers.get('content-type') || ''), '/assets/rules.json served as JSON');

if (flags.includes('--www')) {
  const u = new URL(base); u.hostname = 'www.' + u.hostname;
  const w = await fetch(u.origin + '/tools/?q=x', { redirect: 'manual' }).catch(e => { ok(false, `www: request failed (${e.cause?.code || e.message})`); return new Response('', { status: 599 }); });
  ok(w.status === 301 && w.headers.get('location') === `${base}/tools/?q=x`, `www redirects 301 to the apex with path and query (got ${w.status} ${w.headers.get('location') || ''})`);
}

console.log(fails ? `check-live: ${fails} failed` : 'check-live: OK');
process.exit(fails ? 1 : 0);
