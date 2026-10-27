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

test('client formats follow each client\'s docs', () => {
  for (const t of tools) {
    const p = buildPreset(t, rules);
    if (!p) continue;
    const c = JSON.parse(p.claude).mcpServers[p.key];
    const k = JSON.parse(p.cursor).mcpServers[p.key];
    if (c.url) {
      assert.equal(c.type, 'http', `${t.slug}: Claude Code URL servers need type http`);
      assert.equal(k.type, undefined, `${t.slug}: Cursor remote entries are url + headers`);
    } else {
      assert.equal(k.type, 'stdio', `${t.slug}: Cursor local entries are type stdio`);
    }
    assert.doesNotMatch(p.cursor, /\$\{(?!env:)[A-Za-z_]/, `${t.slug}: Cursor only expands \${env:VAR}`);
    // Codex never sees literal ${VAR} in env
    assert.doesNotMatch(p.codex.split('.env]')[1] || '', /^\w+ = "\$\{/m, t.slug);
    if (!p.locked) assert.match(p.claudeSettings, /"ask"/);
  }
});
