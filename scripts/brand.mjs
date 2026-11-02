// Generates brand assets into src/static/ (committed; the build copies them to dist/).
// favicon.svg is written directly; og.png, apple-touch-icon.png and favicon.ico are
// rendered with headless Chrome. Run: npm run brand
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/data.mjs';
import { MARK } from '../src/layout.mjs';
import { loadData } from '../src/data.mjs';
import { buildPreset } from '../src/presets.mjs';
import { rulesFromTools } from '../src/assets/lockdown.js';
import { CLASS, presetState } from '../src/components.mjs';

const TOOLS_ONLY = process.argv.includes('--tools');

const OUT = path.join(ROOT, 'src/static');
fs.mkdirSync(OUT, { recursive: true });
const RED = '#d71f28';
// Favicon: an "R" stroke in the red block (the full "RED" is unreadable at 16px).
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${RED}"/><path d="M11 25V7h6.2a4.6 4.6 0 0 1 0 9.2H11M15.6 16.2L22.6 25" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="square"/></svg>\n`;
fs.writeFileSync(path.join(OUT, 'favicon.svg'), FAVICON);

const mark = MARK.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
const lock = `<svg viewBox="0 0 16 16" width="26" height="26"><path fill="#ff4f57" fill-rule="evenodd" d="M4 7V5a4 4 0 0 1 8 0v2h1.5v8.5h-11V7zm2 0h4V5a2 2 0 0 0-4 0zm1 3v3h2v-3z"/></svg>`;


const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  // Per-tool cards: name, default -> preset class, and the flag that does it.
  const d = loadData();
  const rules = rulesFromTools(d.tools);
  const font = n => `data:font/woff2;base64,${fs.readFileSync(path.join(OUT, 'fonts', n)).toString('base64')}`;
  const ff = `@font-face{font-family:Inter;font-weight:100 900;src:url(${font('inter-var-latin.woff2')})}@font-face{font-family:JBM;font-weight:100 800;src:url(${font('jetbrains-mono-var-latin.woff2')})}`;
  const e = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  fs.mkdirSync(path.join(OUT, 'og'), { recursive: true });
  const pill = (txt, kind) => `<span class="pill ${kind}">${kind === 'read' ? lock : ''}${e(txt)}</span>`;
  for (const t of d.tools) {
    const st = presetState(t), dead = ['deprecated', 'archived'].includes(t.status);
    const preset = dead ? null : buildPreset(t, rules);
    const def = pill(CLASS[t.labels.default_class].label, t.labels.default_class);
    const after = dead ? pill(t.status === 'archived' ? 'Archived' : 'Deprecated', 'destructive')
      : st === 'read' ? (t.labels.default_class === 'read' ? '' : `<span class="arr">→</span>${pill('Read-only', 'read')}`)
      : st === 'nopreset' ? '' : `<span class="arr">→</span>${pill('No read-only mode', 'noro')}`;
    const flag = preset?.changes?.[0] ? `<div class="flag"><span>${preset.applied ? 'The switch' : 'Change'}</span><code>${e(preset.changes[0].replace(/^(added|set|removed) /i, '').replace('/absolute/path/to/', ''))}</code></div>`
      : st === 'none' && !dead ? '<div class="flag"><span>Only control</span><code>a read-only credential</code></div>' : '';
    await page.setContent(`<!doctype html><html><head><style>${ff}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:Inter,sans-serif;color:#f6f4f7;background:radial-gradient(700px 420px at 95% -10%,rgba(215,31,40,.45),transparent 70%),#121014;padding:64px 80px;position:relative}
body::after{content:"";position:absolute;left:0;right:0;bottom:0;height:14px;background:${RED}}
.brand{display:flex;align-items:center;gap:14px}.brand svg{width:90px;height:52px}.brand b{font-size:40px;font-weight:800;letter-spacing:-1px}
.url{position:absolute;top:78px;right:80px;font-size:26px;color:#c3bec8;font-weight:600}
h1{font-size:${t.name.length > 28 ? 60 : 74}px;line-height:1.05;letter-spacing:-2.5px;font-weight:800;margin-top:54px;max-width:1040px}
.path{display:flex;align-items:center;gap:18px;margin-top:34px}
.pill{display:inline-flex;align-items:center;gap:10px;font-weight:700;border-radius:99px;padding:8px 24px;font-size:32px;border:2px solid}
.pill.read{background:#f6f4f7;color:#18161b;border-color:#f6f4f7}.pill.read svg path{fill:${RED}}
.pill.write{background:#2a2110;color:#f2c35a;border-color:#5f4917}
.pill.destructive{background:#33101f;color:#ff94c2;border-color:#6e2546;border-radius:6px}
.pill.unknown{color:#c3bec8;border-style:dashed}
.pill.noro{background:#2a2110;color:#f2c35a;border:3px dashed #f2c35a;border-radius:6px}
.arr{font-size:40px;color:#c3bec8}
.flag{margin-top:38px;display:flex;align-items:center;gap:18px;font-size:26px;color:#c3bec8}
.flag code{font-family:JBM,monospace;font-size:30px;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:8px 16px;max-width:860px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style></head><body><div class="brand">${mark}<b>Presets</b></div><div class="url">redpresets.dev</div>
<h1>${e(t.name)}</h1><div class="path">${def}${after}</div>${flag}</body></html>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(OUT, 'og', t.slug + '.png') });
  }
  console.log(`${d.tools.length} tool OG images -> src/static/og/`);
  if (TOOLS_ONLY) { await browser.close(); process.exit(0); }
  // Main card: same Inter face as the site, and the "Can write -> Read-only" row from the tool cards.
  const OG = `<!doctype html><html><head><style>${ff}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:Inter,sans-serif;color:#f6f4f7;
background:radial-gradient(800px 500px at 95% -10%,rgba(215,31,40,.5),transparent 70%),#121014;padding:64px 80px;position:relative}
body::after{content:"";position:absolute;left:0;right:0;bottom:0;height:14px;background:${RED}}
.brand{display:flex;align-items:center;gap:14px}.brand svg{width:90px;height:52px}.brand b{font-size:40px;font-weight:800;letter-spacing:-1px}
.url{position:absolute;top:78px;right:80px;font-size:26px;color:#c3bec8;font-weight:600}
h1{font-size:70px;line-height:1.04;letter-spacing:-2.5px;font-weight:800;margin-top:48px;max-width:1040px}
h1 em{font-style:normal;color:#ff5a61}
.sub{margin-top:22px;font-size:28px;color:#c3bec8}
.row{position:absolute;left:80px;right:80px;bottom:64px;display:flex;align-items:center;gap:18px;padding-top:30px;border-top:1px solid rgba(255,255,255,.14)}
.pill{display:inline-flex;align-items:center;gap:10px;font-weight:700;border-radius:99px;padding:8px 24px;font-size:30px;border:2px solid}
.pill.read{background:#f6f4f7;color:#18161b;border-color:#f6f4f7}.pill.read svg path{fill:${RED}}
.pill.write{background:#2a2110;color:#f2c35a;border-color:#5f4917}
.arr{font-size:38px;color:#c3bec8}
.row code{margin-left:auto;font-family:JBM,monospace;font-size:26px;color:#fff;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:8px 16px}
</style></head><body>
<div class="brand">${mark}<b>Presets</b></div><div class="url">redpresets.dev</div>
<h1>Let your AI agent look at prod. <em>Not change it.</em></h1>
<p class="sub">Read-only MCP presets for Claude Code, Codex &amp; Cursor</p>
<div class="row">${pill('Can write', 'write')}<span class="arr">→</span>${pill('Read-only', 'read')}<code>--read-only</code></div>
</body></html>`;
  await page.setContent(OG);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, 'og.png') });
  const icon = async (size, file, pad = 0) => {
    await page.setViewportSize({ width: size, height: size });
    const inner = FAVICON.replace('rx="7"', pad ? 'rx="0"' : 'rx="7"');
    await page.setContent(`<style>*{margin:0}body{width:${size}px;height:${size}px;background:${pad ? RED : 'transparent'}}svg{display:block;width:${size}px;height:${size}px}</style>${inner}`);
    return page.screenshot({ path: file, omitBackground: !pad });
  };
  await icon(180, path.join(OUT, 'apple-touch-icon.png'), 1);
  const png32 = await icon(32, path.join('/tmp', 'fav32.png'));
  // ICO container holding one 32x32 PNG
  const hdr = Buffer.alloc(22);
  hdr.writeUInt16LE(0, 0); hdr.writeUInt16LE(1, 2); hdr.writeUInt16LE(1, 4);
  hdr.writeUInt8(32, 6); hdr.writeUInt8(32, 7); hdr.writeUInt8(0, 8); hdr.writeUInt8(0, 9);
  hdr.writeUInt16LE(1, 10); hdr.writeUInt16LE(32, 12); hdr.writeUInt32LE(png32.length, 14); hdr.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(OUT, 'favicon.ico'), Buffer.concat([hdr, png32]));
} finally { await browser.close(); }
console.log('brand assets -> src/static/');
