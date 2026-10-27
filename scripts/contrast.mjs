// WCAG AA contrast check for the colour tokens in style.css (light + dark).
// Usage: node scripts/contrast.mjs  (exits 1 on any failing pair)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const css = readFileSync(new URL('../src/assets/style.css', import.meta.url), 'utf8');

export function tokens(scheme) {
  const grab = block => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6})\b/gi)].map(m => [m[1], m[2]]));
  const light = grab(css.match(/:root\s*\{([^}]*)\}/)[1]);
  if (scheme === 'light') return light;
  const dark = css.match(/prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/)[1];
  return { ...light, ...grab(dark) };
}
const lum = hex => {
  let h = hex.slice(1); if (h.length === 3) h = [...h].map(c => c + c).join('');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [foreground, background, minimum ratio]. 4.5 = body text, 3 = icons/large text/UI.
export const PAIRS = [
  ['fg', 'bg', 4.5], ['fg', 'card', 4.5], ['fg', 'soft', 4.5], ['muted', 'bg', 4.5], ['muted', 'card', 4.5], ['muted', 'soft', 4.5],
  ['fg', 'gray-bg', 4.5], ['muted', 'gray-bg', 4.5],
  ['on-red', 'red', 4.5], ['on-red', 'red-d', 4.5], ['red-ink', 'bg', 4.5], ['red-ink', 'card', 4.5], ['red-ink', 'red-bg', 4.5],
  ['on-ink', 'ink', 4.5], ['lock', 'ink', 3],
  ['amber', 'amber-bg', 4.5], ['amber', 'card', 4.5],
  ['danger', 'danger-bg', 4.5], ['danger', 'danger-bg2', 4.5], ['danger', 'card', 4.5],
  ['info', 'info-bg', 4.5],
  ['code-fg', 'code-bg', 4.5], ['code-dim', 'code-bg', 4.5],
  ['hero-fg', 'hero-bg', 4.5], ['hero-muted', 'hero-bg', 4.5], ['hero-red', 'hero-bg', 4.5],
];

export function check() {
  const fails = [];
  for (const scheme of ['light', 'dark']) {
    const t = tokens(scheme);
    for (const [f, b, min] of PAIRS) {
      if (!t[f] || !t[b]) { fails.push({ scheme, f, b, r: 0, min, missing: true }); continue; }
      const r = ratio(t[f], t[b]);
      if (r < min) fails.push({ scheme, f, b, r, min });
    }
  }
  return fails;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fails = check();
  for (const x of fails) console.log(`FAIL ${x.scheme}: --${x.f} on --${x.b} = ${x.r.toFixed(2)} (< ${x.min})${x.missing ? ' [missing token]' : ''}`);
  console.log(fails.length ? `${fails.length} failing pairs` : `contrast OK: ${PAIRS.length * 2} pairs pass WCAG AA`);
  process.exit(fails.length ? 1 : 0);
}
