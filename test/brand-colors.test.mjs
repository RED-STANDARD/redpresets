// Owner rule: red identity, never green. Fails on any green/lime colour (hue 70–170°) in the
// stylesheet, scripts, generators or static assets. Greys and near-greys are fine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(css|m?js|svg|html|json|webmanifest)$/.test(e.name)) files.push(p); } };
for (const d of ['src', 'scripts']) walk(path.join(ROOT, d));

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return { h: (h + 360) % 360, s, l };
}
export const isGreen = (r, g, b) => { const { h, s } = hsl(r, g, b); return s > 0.12 && h >= 70 && h <= 170; };

function colours(text) {
  const out = [];
  for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    let x = m[1]; if (x.length === 3) x = [...x].map(c => c + c).join('');
    out.push([m[0], parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16)]);
  }
  for (const m of text.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) out.push([m[0], +m[1], +m[2], +m[3]]);
  for (const m of text.matchAll(/[:=]\s*["']?(green|lime|limegreen|lawngreen|chartreuse|olive|seagreen|forestgreen|teal)\b/gi)) out.push([m[0], 0, 128, 0]);
  return out;
}

test('the detector knows green from red', () => {
  assert.ok(isGreen(0xc8, 0xe6, 0xa0), 'old lime string colour');
  assert.ok(isGreen(0x2e, 0xa0, 0x43));
  assert.ok(!isGreen(0xff, 0x5a, 0x61) && !isGreen(0x8d, 0x87, 0x94) && !isGreen(0xb0, 0x7a, 0x00));
});

test('no green or lime anywhere in src/ or scripts/', () => {
  assert.ok(files.length > 5);
  const bad = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const [raw, r, g, b] of colours(text)) if (isGreen(r, g, b)) bad.push(`${path.relative(ROOT, f)}: ${raw}`);
  }
  assert.deepEqual(bad, []);
});
