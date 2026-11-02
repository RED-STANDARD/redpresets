// Search text, preset state, formatter/highlighter, CSP and the engine extras the UI relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadData } from '../src/data.mjs';
import { searchText, presetState } from '../src/components.mjs';
import { formatJson, highlight, stripRemoved } from '../src/assets/highlight.js';
import { lockdown, rulesFromTools } from '../src/assets/lockdown.js';
import { META_CSP, HEADER_CSP, parseCsp } from '../src/csp.mjs';

const d = loadData();
const rules = rulesFromTools(d.tools);
const tool = slug => d.tools.find(t => t.slug === slug);

test('search matches slug, repo, image, labels, flags and vendor', () => {
  const g = searchText(tool('mcp-grafana'), d.categories);
  for (const q of ['mcp-grafana', 'grafana/mcp-grafana', 'disable-write', 'grafana labs'.split(' ')[0]]) assert.ok(g.includes(q), q);
  const k = searchText(tool('kubernetes-mcp-server'), d.categories);
  assert.ok(k.includes('exec') && k.includes('can delete'), 'flags and class label');
  const none = d.tools.filter(t => presetState(t) === 'none' && !['deprecated', 'archived'].includes(t.status));
  for (const t of none) assert.ok(searchText(t, d.categories).includes('no read-only mode'), t.slug);
});

test('presetState separates preset, built-in read-only and no read-only mode', () => {
  assert.equal(presetState(tool('mcp-grafana')), 'read');
  assert.equal(presetState(tool('datadog-mcp')), 'none');
  assert.equal(presetState(tool('trivy-mcp')), 'nopreset');
});

test('formatJson round-trips and keeps short arrays on one line', () => {
  const v = { mcpServers: { a: { command: 'npx', args: ['-y', 'x', '--read-only'], env: { A: '1' } } } };
  const s = formatJson(v);
  assert.deepEqual(JSON.parse(s), v);
  assert.match(s, /"args": \["-y", "x", "--read-only"\]/);
  const long = { args: Array.from({ length: 30 }, (_, i) => 'argument-' + i) };
  assert.deepEqual(JSON.parse(formatJson(long)), long);
  assert.ok(formatJson(long).split('\n').every(l => l.length <= 100));
});

test('highlight escapes HTML and marks only new tokens', () => {
  const base = formatJson({ a: { args: ['x'] } });
  const out = formatJson({ a: { args: ['x', '--read-only'] } });
  const h = highlight(out, { base });
  assert.match(h, /<mark class="new"><span class="ts">&quot;--read-only&quot;<\/span><\/mark>/);
  assert.ok(!/<mark class="new"><span class="ts">&quot;x&quot;/.test(h));
  assert.match(h, /class="ln add"/);
  assert.ok(!highlight('{"a":"<script>"}').includes('<script>'));
  // removed lines show (struck through), new tokens on the replacing line are marked
  const d = highlight('{\n  "args": ["y", "--read-only"]\n}', { base: '{\n  "args": ["y"],\n  "env": {}\n}' });
  assert.match(d, /<span class="ln del"><span class="sr">Removed: <\/span>  <span class="tk">&quot;args&quot;/);
  assert.match(d, /class="ln del">[\s\S]*&quot;env&quot;/);
  assert.match(d, /class="ln add">[\s\S]*<mark class="new"><span class="ts">&quot;--read-only&quot;/);
  assert.ok(!/<mark class="new"><span class="ts">&quot;y&quot;/.test(d));
  assert.equal(highlight('a\nb', { base: 'a\nb' }).includes(' add') || highlight('a\nb', { base: 'a\nb' }).includes(' del'), false);
  assert.match(highlight('[mcp_servers.x]\n# c\nk = "v"'), /class="th"[\s\S]*class="tc"[\s\S]*class="ts"/);
});

test('lockdown returns the original config for diffing and flags admin credentials', () => {
  const text = fs.readFileSync(new URL('./samples/claude-mixed.mcp.json', import.meta.url), 'utf8');
  const res = lockdown(text, rules);
  assert.deepEqual(res.original, JSON.parse(text));
  const aws = res.results.find(r => r.name === 'aws');
  assert.ok(aws.ctx.warnings.some(w => w.startsWith('Credential check: AWS_PROFILE=prod-admin')));
  const plain = lockdown('{"mcpServers":{"g":{"command":"docker","args":["run","grafana/mcp-grafana"],"env":{"GRAFANA_URL":"https://admin-panel.example","AWS_PROFILE":"https://root.example"}}}}', rules);
  assert.ok(!plain.results[0].ctx.warnings.some(w => w.startsWith('Credential check')), 'URL hostnames are not credentials');
});

test('meta CSP and header CSP agree on shared directives', () => {
  const m = parseCsp(META_CSP), h = parseCsp(HEADER_CSP);
  for (const k of Object.keys(m)) assert.equal(m[k], h[k], k);
  assert.ok(!('frame-ancestors' in m) && h['frame-ancestors'] === "'none'");
  assert.equal(h['script-src'], "'self'");
});

test('highlighted text keeps the exact source text', () => {
  const src = formatJson({ a: { args: ['x', '<y>'] } });
  const text = stripRemoved(highlight(src, { base: '{}' })).replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.equal(text, src);
});
