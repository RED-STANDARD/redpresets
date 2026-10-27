import test from 'node:test';
import assert from 'node:assert/strict';
import { check, ratio } from '../scripts/contrast.mjs';

test('ratio math matches known values', () => {
  assert.equal(Math.round(ratio('#000000', '#ffffff')), 21);
  assert.equal(ratio('#777777', '#777777'), 1);
});
test('all colour token pairs pass WCAG AA in light and dark', () => {
  assert.deepEqual(check(), []);
});
test('no green in the palette', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/assets/style.css', import.meta.url), 'utf8');
  for (const [, h] of css.matchAll(/#([0-9a-f]{6})\b/gi)) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    assert.ok(!(g > r + 30 && g > b + 30), `green-ish colour #${h}`);
  }
});
