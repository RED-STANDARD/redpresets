import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.mjs';
import { buildPreset } from '../src/presets.mjs';
import { rulesFromTools } from '../src/assets/lockdown.js';

const { tools } = loadData();
const rules = rulesFromTools(tools);

test('preset label agrees with the engine', () => {
  for (const t of tools) {
    const p = buildPreset(t, rules);
    if (!p) continue;
    assert.equal(p.locked, t.labels.preset_class === 'read', `${t.slug}: label says ${t.labels.preset_class}, engine says ${p.status}`);
  }
});

test('every preset parses and Codex output has a server table', () => {
  for (const t of tools) {
    const p = buildPreset(t, rules);
    if (!p) continue;
    JSON.parse(p.claude); JSON.parse(p.cursor);
    assert.match(p.codex, new RegExp(`^\\[mcp_servers\\.${p.key}\\]`, 'm'), t.slug);
    assert.match(p.codex, /default_tools_approval_mode = "(writes|prompt)"/, t.slug);
  }
});

test('Cursor preset uses ${env:VAR}', () => {
  const t = tools.find(x => x.slug === 'github-mcp-server');
  const p = buildPreset(t, rules);
  assert.match(p.cursor, /\$\{env:GITHUB_PAT\}/);
  assert.doesNotMatch(p.cursor, /\$\{GITHUB_PAT\}/);
});
