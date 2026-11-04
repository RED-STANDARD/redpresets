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
  if (re) assert.match([res.vet, res.reason, ...res.ctx.warnings].filter(Boolean).join(' '), re);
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

const K = 'kubernetes-mcp-server';
const KIMG = 'quay.io/containers/kubernetes_mcp_server';
test('B: exact pins 0.0.44–0.0.67 always get --read-only (conf.d can set read_only = false)', async () => {
  const { vetEntry } = await import('../src/assets/lockdown.js');
  const rule = rules.find(r => r.slug === K);
  for (const v of ['0.0.44', '0.0.56', '0.0.60', '0.0.67', '^0.0.60']) {
    const { s, res } = locked({ command: 'npx', args: ['-y', `${K}@${v}`] });
    assert.ok(s.args.includes('--read-only'), `${v}: ${JSON.stringify(s.args)}`);
    assert.ok(s.args.includes('--config'));
    assert.match(res.ctx.warnings.join(' '), /conf\.d/);
    assert.equal(relock(s), 'already');
    assert.equal(vetEntry(s, rule), null);
    // our own config without the flag is not accepted
    assert.match(vetEntry({ ...s, args: s.args.filter(a => a !== '--read-only') }, rule) || '', /--read-only is missing/);
  }
  for (const a of [[`${K}==0.0.60`], [`${K}@0.0.60`], ['--from', `${K}==0.0.60`, K]]) {
    const { s } = locked({ command: 'uvx', args: a });
    assert.ok(s.args.includes('--read-only'), JSON.stringify(s.args));
  }
  const { s } = locked({ command: 'docker', args: ['run', '-i', '--rm', `${KIMG}:v0.0.60`] });
  assert.ok(s.args.indexOf('--read-only') > s.args.indexOf(`${KIMG}:v0.0.60`), 'flag goes after the image');
  // 0.0.68 and later: never added (they stop on it)
  for (const v of ['0.0.68', '0.1.1']) assert.ok(!locked({ command: 'npx', args: ['-y', `${K}@${v}`] }).s.args.includes('--read-only'));
  assert.ok(!locked({ command: 'docker', args: ['run', '-i', '--rm', `${KIMG}:latest`] }).s.args.includes('--read-only'));
});

test('B: ranges that reach below 0.0.68 are rewritten to one exact release', () => {
  for (const v of ['>=0.0.44', '>=0.0.60', '~0.0.60', '>=0.0.67']) {
    const { s, res } = one({ command: 'npx', args: ['-y', `${K}@${v}`] });
    assert.equal(res.status, 'unsafe-version', v);
    assert.match(res.ctx.warnings[0], /range/);
    assert.deepEqual(s.args.slice(0, 2), ['-y', `${K}@0.1.1`]);
    assert.ok(LOCKED.has(relock(s)), 'the exact pin then locks');
  }
  for (const a of [[`${K}>=0.0.44`], [`${K}~=0.0.60`], ['--from', `${K}>=0.0.50`, K]]) notLocked({ command: 'uvx', args: a }, /range/);
  notLocked({ command: 'docker', args: ['run', '-i', '--rm', `${KIMG}:0.0`] });
  // ranges that start at 0.0.68 or later still lock
  for (const v of ['>=0.0.68', '^0.1.0', '~0.1.1', '>=0.1.0']) locked({ command: 'npx', args: ['-y', `${K}@${v}`] });
});

test('C: argocd-mcp 0.4.0 (published without code) is not locked', async () => {
  const { vetEntry } = await import('../src/assets/lockdown.js');
  const rule = rules.find(r => r.slug === 'argocd-mcp');
  for (const v of ['0.4.0', '^0.4.0', '~0.4.0']) {
    const { s, res } = one({ command: 'npx', args: [`argocd-mcp@${v}`, 'stdio'] });
    assert.equal(res.status, 'unsafe-version', v);
    assert.match(res.ctx.warnings[0], /published without its code/);
    assert.deepEqual(s.args, ['argocd-mcp@0.9.0', 'stdio']);
  }
  assert.match(vetEntry({ command: 'npx', args: ['argocd-mcp@0.4.0', 'stdio'], env: { MCP_READ_ONLY: 'true' } }, rule) || '', /without its code/);
  for (const v of ['0.3.0', '0.5.0', '0.9.0', '^0.3.0', '>=0.5.0']) locked({ command: 'npx', args: [`argocd-mcp@${v}`, 'stdio'] });
});

test('C: mcp-grafana on PyPI needs 1.0.0 or later (0.1.x is the old Python package)', () => {
  for (const a of [['mcp-grafana'], ['mcp-grafana==0.1.2'], ['mcp-grafana>=0.1.0'], ['--from', 'mcp-grafana==0.1.0', 'mcp-grafana']])
    notLocked({ command: 'uvx', args: a }, /older Python package/);
  const { s } = one({ command: 'uvx', args: ['--from', 'mcp-grafana', 'mcp-grafana'] });
  assert.deepEqual(s.args.slice(0, 2), ['--from', 'mcp-grafana==2.2.0']);
  for (const v of ['1.0.0', '2.2.0']) locked({ command: 'uvx', args: [`mcp-grafana==${v}`] });
  // the floor is PyPI only: docker and the binary behave as before
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'grafana/mcp-grafana', '-t', 'stdio'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'grafana/mcp-grafana:0.7.0', '-t', 'stdio'] });
  locked({ command: 'mcp-grafana', args: [] });
});

test('C: azure-mcp is written with a stable pin, and @latest gets a warning', async () => {
  const { buildPreset } = await import('../src/presets.mjs');
  const t = tools.find(x => x.slug === 'azure-mcp');
  assert.deepEqual(t.base_config.args.slice(0, 2), ['-y', '@azure/mcp@3.0.0']);
  const p = buildPreset(t, rules);
  assert.ok(p.locked);
  assert.ok(!JSON.stringify(p).includes('@azure/mcp@latest'));
  for (const spec of ['@azure/mcp@latest', '@azure/mcp']) {
    const { res } = locked({ command: 'npx', args: ['-y', spec, 'server', 'start'] });
    assert.match(res.ctx.warnings.join(' '), /can be a prerelease.*@azure\/mcp@3\.0\.0/);
  }
  const { res } = locked({ command: 'npx', args: ['-y', '@azure/mcp@3.0.0', 'server', 'start'] });
  assert.doesNotMatch(res.ctx.warnings.join(' '), /prerelease/);
});

test('E: the same generated file is listed once, not once per server', () => {
  const servers = {};
  for (let i = 0; i < 50; i++) servers['k' + i] = { command: 'npx', args: ['-y', `kubernetes-mcp-server@0.1.${i % 2}`] };
  servers.old = { command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.60'] };
  const r = lockdown(JSON.stringify({ mcpServers: servers }), rules);
  assert.equal(r.results.filter(x => LOCKED.has(x.status)).length, 51);
  assert.equal(r.files.length, 1);
  assert.match(r.files[0].path, /kubernetes-mcp-readonly\.toml$/);
  assert.equal(r.results[0].ctx.files.length, 1, 'each result still records its own file');
});
