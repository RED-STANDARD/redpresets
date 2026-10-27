// Generates brand assets into src/static/ (committed; the build copies them to dist/).
// favicon.svg is written directly; og.png, apple-touch-icon.png and favicon.ico are
// rendered with headless Chrome. Run: npm run brand
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/data.mjs';
import { MARK } from '../src/layout.mjs';

const OUT = path.join(ROOT, 'src/static');
fs.mkdirSync(OUT, { recursive: true });
const RED = '#d71f28';
// Favicon: an "R" stroke in the red block (the full "RED" is unreadable at 16px).
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${RED}"/><path d="M11 25V7h6.2a4.6 4.6 0 0 1 0 9.2H11M15.6 16.2L22.6 25" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="square"/></svg>\n`;
fs.writeFileSync(path.join(OUT, 'favicon.svg'), FAVICON);

const mark = MARK.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
const lock = `<svg viewBox="0 0 16 16" width="26" height="26"><path fill="#ff4f57" fill-rule="evenodd" d="M4 7V5a4 4 0 0 1 8 0v2h1.5v8.5h-11V7zm2 0h4V5a2 2 0 0 0-4 0zm1 3v3h2v-3z"/></svg>`;
const OG = `<!doctype html><html><head><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#f6f4f7;
background:radial-gradient(800px 500px at 95% -10%,rgba(215,31,40,.55),transparent 70%),#121014;padding:72px 80px;position:relative}
body::after{content:"";position:absolute;left:0;right:0;bottom:0;height:14px;background:${RED}}
.brand{display:flex;align-items:center;gap:18px}
.brand svg{width:130px;height:75px}
.brand span{font-size:64px;font-weight:800;letter-spacing:-2px}
.url{position:absolute;top:92px;right:80px;font-size:28px;color:#c3bec8;font-weight:600}
h1{font-size:76px;line-height:1.02;letter-spacing:-3px;font-weight:800;margin-top:58px;max-width:980px}
h1 em{font-style:normal;color:#ff5a61}
p{margin-top:34px;font-size:30px;color:#c3bec8;display:flex;align-items:center;gap:16px;white-space:nowrap}
.pill{flex:none;display:inline-flex;align-items:center;gap:10px;background:#f6f4f7;color:#18161b;font-weight:700;border-radius:99px;padding:6px 20px 6px 14px;font-size:26px}
.pill svg path{fill:${RED}}
</style></head><body>
<div class="brand">${mark}<span>Presets</span></div>
<div class="url">redpresets.dev</div><h1>Let your AI agent look at prod. <em>Not change it.</em></h1>
<p><span class="pill">${lock}Read-only</span> MCP presets for Claude Code, Codex &amp; Cursor</p>
</body></html>`;

const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(OG);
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
