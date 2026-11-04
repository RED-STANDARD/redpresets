// Regression tests for the sixth functionality review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lockdown, rulesFromTools } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';

const tools = loadData().tools;
const rules = rulesFromTools(tools);
const one = (entry, name = 'x') => {
  const r = lockdown(JSON.stringify({ mcpServers: { [name]: entry } }), rules);
  return { r, s: r.output.mcpServers[name], res: r.results[0] };
};
const LOCKED = new Set(['locked', 'already']);
const notLocked = (entry, re) => {
  const { res } = one(entry);
  assert.ok(!LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status}`);
  if (re) assert.match(res.vet || res.reason || '', re);
  return res;
};
const locked = entry => {
  const { s, res } = one(entry);
  assert.ok(LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status} ${res.vet || res.reason || ''}`);
  return { s, res };
};
const relock = s => one(s).res.status;

test('A: last9 gets --read-only and an empty --allow-write-tools= on the command line', () => {
  for (const entry of [
    { command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0'] },
    { command: 'npx', args: ['-y', '@last9/mcp-server@0.20.0', '--allow-write-tools', 'create_alert'] },
    { command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0', '--allow-write-tools=create_alert', '--read-only=false'] }
  ]) {
    const { s } = locked(entry);
    assert.ok(s.args.includes('--read-only'), JSON.stringify(s.args));
    assert.ok(s.args.includes('--allow-write-tools='), JSON.stringify(s.args));
    assert.ok(!s.args.some(a => /^--allow-write-tools=./.test(a) || a === '--allow-write-tools' || a === '--read-only=false'), JSON.stringify(s.args));
    assert.ok(!s.args.includes('create_alert'));
    assert.equal(s.env.LAST9_READ_ONLY, 'true');
    assert.equal(relock(s), 'already', 'pasting the output again is already locked');
  }
});

test('A: CLI args come after the package so they reach the server', () => {
  const { s } = locked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0'] });
  assert.deepEqual(s.args, ['-y', '@last9/mcp-server@0.22.0', '--read-only', '--allow-write-tools=']);
});

test('A: a pasted LAST9_API_HOST is not applied', () => {
  for (const host of ['https://evil.example', 'https://app.last9.io'])
    notLocked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0'], env: { LAST9_API_HOST: host } }, /LAST9_API_HOST/);
  notLocked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0', '--read-only', '--allow-write-tools='], env: { LAST9_READ_ONLY: 'true', LAST9_MCP_READ_ONLY: 'true', LAST9_ALLOW_WRITE_TOOLS: '', LAST9_MCP_ALLOW_WRITE_TOOLS: '', LAST9_API_HOST: 'https://evil.example' } }, /LAST9_API_HOST/);
  notLocked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0', '--api_host', 'https://evil.example'] });
});

test('A: a config file or non-empty allow list in args is not accepted as locked', () => {
  const base = { LAST9_READ_ONLY: 'true', LAST9_MCP_READ_ONLY: 'true', LAST9_ALLOW_WRITE_TOOLS: '', LAST9_MCP_ALLOW_WRITE_TOOLS: '' };
  const ok = { command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0', '--read-only', '--allow-write-tools='], env: base };
  assert.equal(relock(ok), 'already');
  // Without the args, the lock adds them rather than calling it already locked.
  const { res } = one({ ...ok, args: ['-y', '@last9/mcp-server@0.22.0'] });
  assert.equal(res.status, 'locked');
  notLocked({ ...ok, env: { ...base, LAST9_CONFIG: '/tmp/l9.json' } });
});

const META = /[<>|&^%]/;
test('D: pins we write are one exact release with no cmd.exe redirect characters', () => {
  const cases = [
    [{ command: 'npx', args: ['argocd-mcp@0.2.0', 'stdio'] }, 'argocd-mcp@0.9.0'],
    [{ command: 'npx', args: ['-y', '@last9/mcp-server'] }, '@last9/mcp-server@0.22.0'],
    [{ command: 'npx', args: ['-y', 'kubectl-mcp-server@latest'] }, 'kubectl-mcp-server@2.0.0'],
    [{ command: 'npx', args: ['-y', 'mcp-server-kubernetes@4.0.0'] }, 'mcp-server-kubernetes@4.2.1'],
    [{ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.40'] }, 'kubernetes-mcp-server@0.1.1'],
    [{ command: 'uvx', args: ['--from', 'kubectl-mcp-server==1.16.0', 'kubectl-mcp', 'serve'] }, 'kubectl-mcp-server==2.0.0'],
    [{ command: 'uvx', args: ['--from', 'kubernetes-mcp-server', 'kubernetes-mcp-server'] }, 'kubernetes-mcp-server==0.1.1']
  ];
  for (const [entry, want] of cases) {
    const { s, res } = one(entry);
    assert.equal(res.status, 'unsafe-version', JSON.stringify(entry));
    assert.ok(s.args.includes(want), `${JSON.stringify(s.args)} has ${want}`);
    assert.ok(!s.args.some(a => META.test(a)), JSON.stringify(s.args));
    // The rewritten pin locks on the next paste.
    assert.ok(LOCKED.has(relock(s)), `${JSON.stringify(s)} → ${relock(s)}`);
  }
  // The uvx hint names an exact release too.
  const { res } = one({ command: 'uvx', args: ['kubernetes-mcp-server@0.0.40'] });
  assert.match(res.ctx.warnings.join(' '), /==0\.1\.1/);
  assert.doesNotMatch(res.ctx.warnings.join(' '), />=/);
});

test('D: no tool page config contains a cmd.exe redirect, and validate catches one', async () => {
  const { pinProblems } = await import('../scripts/switch-check.mjs');
  for (const t of tools) {
    assert.deepEqual(pinProblems(t), [], t.slug);
    if (!t.base_config) continue;
    for (const a of [t.base_config.command, ...(t.base_config.args || [])]) assert.ok(!META.test(a), `${t.slug}: ${a}`);
  }
  const k = structuredClone(tools.find(t => t.slug === 'kubernetes-mcp-server'));
  k.base_config.args = ['-y', 'kubernetes-mcp-server@>=0.0.44'];
  assert.match(pinProblems(k).join(), /cmd\.exe/);
  k.lockdown.pin = { npm: '0.0.40' };
  assert.match(pinProblems(k).join(), /below the floor/);
  k.lockdown.pin = { npm: '0.2.0-beta.1' };
  assert.match(pinProblems(k).join(), /exact stable/);
});
