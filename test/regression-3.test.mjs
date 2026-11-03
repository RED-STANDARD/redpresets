// Regression tests for the third functionality review (A-N). Every case in the fixture comes
// from the review repro scripts. The expected status for each server
// was reviewed by hand; the oracle below also checks every "locked" output on its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lockdown, rulesFromTools, vetEntry, parseConfig, toCodexToml } from '../src/assets/lockdown.js';
import { lineDiff } from '../src/assets/highlight.js';
import { loadData } from '../src/data.mjs';
import { EVIL, outEntry, forOracle } from './helpers/oracle.mjs';

const rules = rulesFromTools(loadData().tools);
const cases = JSON.parse(fs.readFileSync(new URL('./fixtures/regression-cases-3.json', import.meta.url), 'utf8'));
const LOCKED = new Set(['locked', 'already']);
for (const c of cases) {
  test(`review 3: ${c.label}`, () => {
    let r;
    try { r = lockdown(c.cfg, rules, c.opts); } catch (e) {
      assert.ok(c.expect.error, `threw: ${e.message}`); return;
    }
    const got = Object.fromEntries(r.results.map(x => [x.name, x.status]));
    assert.deepEqual(got, c.expect);
    for (const x of r.results) {
      if (!LOCKED.has(x.status)) {
        assert.ok(r.claudeSettings.permissions.deny.length > 0, 'guarded servers get a deny rule');
        continue;
      }
      const rule = rules.find(rr => rr.slug === x.tool.slug);
      const entry = outEntry(r, x);
      assert.ok(entry, `${x.name}: found in output`);
      assert.equal(vetEntry(entry, rule), null, `${x.name}: locked output passes the vet`);
      assert.doesNotMatch(JSON.stringify(forOracle(entry)), EVIL, `${x.name}: no write switch left`);
    }
  });
}

test('A: docker combined short flags are split and the dangerous env removed', () => {
  const r = lockdown(JSON.stringify({ mcpServers: { k: { command: 'docker', args: ['run', '--rm', '-ie', 'ALLOWED_TOOLS=kubectl_delete', 'flux159/mcp-server-kubernetes:4.1.10'] } } }), rules);
  assert.equal(r.results[0].status, 'locked');
  assert.deepEqual(r.output.mcpServers.k.args.slice(0, 4), ['run', '--rm', '-i', '-e']);
  assert.doesNotMatch(JSON.stringify(r.output), /ALLOWED_TOOLS=[^"]/);
});

test('C: every server map is processed (mcpServers, servers, projects)', () => {
  const cfg = { mcpServers: { g: { command: 'mcp-grafana' } }, projects: { '/p': { mcpServers: { gh: { command: 'github-mcp-server', args: ['stdio'] } } } } };
  const r = lockdown(JSON.stringify(cfg), rules);
  assert.equal(r.results.length, 2);
  assert.ok(r.results.every(x => x.status === 'locked'));
  assert.deepEqual(r.output.projects['/p'].mcpServers.gh.args, ['stdio', '--read-only']);
  assert.equal(parseConfig(JSON.stringify(cfg)).maps.length, 2);
});

test('H: Codex TOML skips non-string values and survives __proto__ names', () => {
  const toml = toCodexToml({ a: { command: 'x', env: { N: 1 } }, ['__proto__']: { command: 'y' } });
  assert.match(toml, /Skipped "a"/);
  assert.doesNotMatch(toml, /N = 1/);
});

test('I: lineDiff on ~1 MB input returns quickly', () => {
  const big = Array.from({ length: 40000 }, (_, i) => `"k${i}": "${'v'.repeat(20)}",`).join('\n');
  const t = Date.now();
  lineDiff(big.split('\n'), (big.replace('k7', 'K7') + '\nextra').split('\n'));
  const big2 = Array.from({ length: 3000 }, (_, i) => `l${i}`);
  const ops = lineDiff(big2, big2.map(l => l + 'x'));
  assert.equal(ops.length, 6000, 'past the cap the middle is shown as remove + add');
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`);
});

test('J: docker MCP gateway is its own message, linked to its page', () => {
  const r = lockdown(JSON.stringify({ mcpServers: { d: { command: 'docker', args: ['mcp', 'gateway', 'run'] } } }), rules);
  assert.equal(r.results[0].status, 'unknown');
  assert.equal(r.results[0].reason, 'gateway');
});

test('L: header names are case-insensitive with one canonical copy', () => {
  const r = lockdown(JSON.stringify({ mcpServers: { g: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { 'x-mcp-readonly': 'false', 'X-MCP-READONLY': 'false' } } } }), rules);
  assert.equal(r.results[0].status, 'locked');
  assert.deepEqual(r.output.mcpServers.g.headers, { 'X-MCP-Readonly': 'true' });
});

import { codeTokens } from '../src/assets/highlight.js';
test('F11: engine messages put flags, paths and TOML keys in code, leaving existing code alone', () => {
  assert.equal(codeTokens('Replace /absolute/path/to/ with it, keep read_only out. Use `--x` or --read-only.'),
    'Replace `/absolute/path/to/` with it, keep `read_only` out. Use `--x` or `--read-only`.');
  assert.equal(codeTokens('Set MCP_READ_ONLY=true in zz-readonly.toml.'), 'Set `MCP_READ_ONLY=true` in `zz-readonly.toml`.');
});
