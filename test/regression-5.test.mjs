// Regression tests for the fifth functionality review.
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
const status = entry => one(entry).res.status;
const notLocked = (entry, re) => {
  const { res } = one(entry);
  assert.ok(!LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status}`);
  if (re) assert.match(res.vet || res.reason || '', re);
  return res;
};
const locked = entry => {
  const { s, res } = one(entry);
  assert.ok(LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status} ${res.vet || ''}`);
  return { s, res };
};

const AWS = 'awslabs.aws-api-mcp-server@latest';
test('2: uvx/pipx --python only takes a plain version number', () => {
  for (const a of [['--python', '3.12'], ['-p', '3.12'], ['--python=3.12'], ['-p', '3'], ['--python-preference', 'only-managed'], ['--color', 'never']])
    locked({ command: 'uvx', args: [...a, AWS] });
  locked({ command: 'pipx', args: ['run', '--python', '3.11', 'awslabs.aws-api-mcp-server'] });
  for (const a of [['--python', '/tmp/evil/python'], ['-p', './py'], ['--python=/tmp/x'], ['-p=/tmp/x'], ['--python', 'pypy@3.10'], ['--python', 'evilexe'],
    ['--python', 'C:\\py\\python.exe'], ['--python', '~/py'], ['--python', '3.12/../../x'], ['--python-preference', 'x'], ['--color', '$(x)'], ['--python']])
    notLocked({ command: 'uvx', args: [...a, AWS] });
  notLocked({ command: 'pipx', args: ['run', '--python', '/tmp/py', 'awslabs.aws-api-mcp-server'] });
  notLocked({ command: 'uv', args: ['tool', 'run', '--python=/tmp/py', AWS] });
});

test('2: uv options that change the package source or folder are refused', () => {
  for (const a of [['--with', 'evil'], ['--with-editable', '.'], ['--with-requirements', 'r.txt'], ['-r', 'r.txt'], ['--index', 'https://e'], ['--default-index=https://e'],
    ['--index-url', 'https://e'], ['-i', 'https://e'], ['--extra-index-url', 'https://e'], ['--find-links', '/tmp'], ['-f', '/tmp'], ['--no-index'], ['--directory', '/tmp'],
    ['--project', '/tmp'], ['--env-file', '.env'], ['--config-file', 'uv.toml'], ['--constraints', 'c.txt'], ['--overrides', 'o.txt'], ['--index-strategy', 'unsafe-best-match'],
    ['--keyring-provider', 'subprocess'], ['--allow-insecure-host', 'e'], ['--build-constraints', 'b.txt'], ['--prerelease', 'allow'], ['--exclude-newer', '2020-01-01']])
    notLocked({ command: 'uvx', args: [...a, AWS] });
  for (const a of [['--index-url', 'x'], ['--pip-args=--index-url=x'], ['--spec', '/tmp/pkg']])
    notLocked({ command: 'pipx', args: ['run', ...a, 'awslabs.aws-api-mcp-server'] });
});

test('6: a docker tag is a version only when it has a dot', () => {
  for (const tag of ['2255127', '20250101', '9999999', '2', 'v2', '5e99140', 'main', '1.19.0-1', '2.0.0-rc1', '1.19.0.dev1', '2.0.0_old'])
    for (const img of [`rohitghumare64/kubectl-mcp-server:${tag}`, `flux159/mcp-server-kubernetes:${tag}`])
      notLocked({ command: 'docker', args: ['run', '-i', '--rm', img] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'rohitghumare64/kubectl-mcp-server:1.24.0'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'rohitghumare64/kubectl-mcp-server:v1.24'] });
});

test('1: kubernetes-mcp-server needs 0.0.44 for read_only in TOML', () => {
  for (const a of [['-y', 'kubernetes-mcp-server@0.0.43', '--read-only'], ['-y', 'kubernetes-mcp-server@0.0.20', '--read-only'], ['-y', 'kubernetes-mcp-server@latest'], ['-y', 'kubernetes-mcp-server']]) {
    const { s, res } = one({ command: 'npx', args: a });
    assert.equal(res.status, 'unsafe-version', a.join(' '));
    assert.ok(s.args.includes('kubernetes-mcp-server@0.1.1'), 'pin rewritten to one exact checked release');
  }
  for (const a of [['kubernetes-mcp-server==0.0.43', '--read-only'], ['kubernetes-mcp-server@latest']]) assert.equal(status({ command: 'uvx', args: a }), 'unsafe-version');
  assert.equal(status({ command: 'kubernetes-mcp-server', args: ['--read-only'] }), 'unsafe-version');
  locked({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.44'] });
  locked({ command: 'uvx', args: ['kubernetes-mcp-server==0.0.44'] });
});

test('1: the user\'s --read-only is kept where it still works, never weakened', () => {
  const cfg = '/absolute/path/to/kubernetes-mcp-readonly.toml';
  const out = a => locked({ command: 'npx', args: ['-y', ...a] }).s.args.slice(1);
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.44', '--read-only']), ['kubernetes-mcp-server@0.0.44', '--config', cfg, '--read-only']);
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.67', '--read-only=true']), ['kubernetes-mcp-server@0.0.67', '--config', cfg, '--read-only']);
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.50', '--read-only', '--read-only']), ['kubernetes-mcp-server@0.0.50', '--config', cfg, '--read-only']);
  // a turned-off copy goes, and (review 6 B) releases below 0.0.68 get a bare --read-only back
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.50', '--read-only=false']), ['kubernetes-mcp-server@0.0.50', '--read-only', '--config', cfg]);
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.50', '--read-only', 'false']), ['kubernetes-mcp-server@0.0.50', '--read-only', '--config', cfg]);
  // 0.0.68+ stop on --read-only: dropped when the pin can install one of them
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.68', '--read-only']), ['kubernetes-mcp-server@0.0.68', '--config', cfg]);
  assert.deepEqual(out(['kubernetes-mcp-server@^0.1.0', '--read-only']), ['kubernetes-mcp-server@^0.1.0', '--config', cfg]);
  // review 6 B: added on an exact pin below 0.0.68 (conf.d can undo the TOML there)
  assert.deepEqual(out(['kubernetes-mcp-server@0.0.50']), ['kubernetes-mcp-server@0.0.50', '--read-only', '--config', cfg]);
  // docker: kept on a release tag, dropped on latest
  const d = img => locked({ command: 'docker', args: ['run', '-i', '--rm', img, '--read-only'] }).s.args;
  assert.ok(d('quay.io/containers/kubernetes_mcp_server:v0.0.60').includes('--read-only'));
  assert.ok(!d('quay.io/containers/kubernetes_mcp_server:latest').includes('--read-only'));
  // our own output pasted back is "already", flag included
  for (const a of [['kubernetes-mcp-server@0.0.50', '--read-only'], ['kubernetes-mcp-server@0.0.50'], ['kubernetes-mcp-server@^0.1.0'], ['kubernetes-mcp-server@0.1.1']]) {
    const r = lockdown(JSON.stringify({ mcpServers: { k: { command: 'npx', args: ['-y', ...a] } } }), rules);
    const again = lockdown(r.outputText, rules);
    assert.equal(again.results[0].status, 'already');
    assert.equal(again.outputText, r.outputText);
  }
  // the vet refuses a turned-off or doubled flag next to our config
  for (const extra of [['--read-only=false'], ['--read-only', '--read-only=0']]) {
    const e = { command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.50', '--config', cfg, ...extra] };
    assert.notEqual(status(e), 'already');
  }
});

test('1: the tool page base config pins one exact release', () => {
  const t = tools.find(x => x.slug === 'kubernetes-mcp-server');
  assert.deepEqual(t.base_config.args, ['-y', 'kubernetes-mcp-server@0.1.1']);
  assert.equal(status(t.base_config), 'locked');
});

test('review 5 item 3: mcp-server-kubernetes needs 4.1.10 and empties ALLOWED_TOOLS', () => {
  for (const v of ['3.6.0', '4.0.0', '4.1.9', '^4', '^4.1.0', '>=3.6.0']) assert.equal(status({ command: 'npx', args: ['-y', `mcp-server-kubernetes@${v}`] }), 'unsafe-version', v);
  assert.equal(status({ command: 'docker', args: ['run', '-i', '--rm', 'flux159/mcp-server-kubernetes:4.1.9'] }), 'unsafe-version');
  for (const v of ['4.1.10', '^4.1.10', '>=4.1.10', '4.2.1']) {
    const { s } = locked({ command: 'npx', args: ['-y', `mcp-server-kubernetes@${v}`], env: { ALLOWED_TOOLS: 'kubectl_delete' } });
    assert.equal(s.env.ALLOWED_TOOLS, '');
    assert.equal(s.env.ALLOW_ONLY_READONLY_TOOLS, 'true');
  }
  const { s } = locked({ command: 'docker', args: ['run', '-i', '--rm', '-e', 'ALLOWED_TOOLS=kubectl_delete', 'flux159/mcp-server-kubernetes:4.1.10'] });
  assert.ok(s.args.includes('ALLOWED_TOOLS=') && !s.args.some(a => /^ALLOWED_TOOLS=./.test(a)));
  // the unpinned form is rewritten to the new floor
  const u = one({ command: 'npx', args: ['-y', 'mcp-server-kubernetes'] });
  assert.deepEqual(u.s.args, ['-y', 'mcp-server-kubernetes@4.2.1']);
});

test('review 5 item 4: kubectl-mcp-server needs npm 2.0.0 but PyPI 1.19.0', () => {
  for (const v of ['1.19.0', '1.24.0', '^1.19.0', '>=1.19.0']) assert.equal(status({ command: 'npx', args: ['-y', `kubectl-mcp-server@${v}`] }), 'unsafe-version', v);
  const u = one({ command: 'npx', args: ['-y', 'kubectl-mcp-server@1.24.0'] });
  assert.deepEqual(u.s.args.slice(0, 2), ['-y', 'kubectl-mcp-server@2.0.0']);
  for (const v of ['2.0.0', '^2.0.0', '>=2.0.0']) locked({ command: 'npx', args: ['-y', `kubectl-mcp-server@${v}`] });
  locked({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==1.19.0', 'kubectl-mcp', 'serve'] });
  locked({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==1.24.0', 'kubectl-mcp', 'serve'] });
  assert.equal(status({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==1.18.0', 'kubectl-mcp', 'serve'] }), 'unsafe-version');
});

test('review 5 item 5: last9 sets both read-only names and empties both allow-write names', () => {
  const want = { LAST9_READ_ONLY: 'true', LAST9_MCP_READ_ONLY: 'true', LAST9_ALLOW_WRITE_TOOLS: '', LAST9_MCP_ALLOW_WRITE_TOOLS: '' };
  for (const env of [undefined, { LAST9_READ_ONLY: 'false', LAST9_ALLOW_WRITE_TOOLS: 'create_alert', LAST9_MCP_ALLOW_WRITE_TOOLS: 'patch_alert' }]) {
    const { s } = locked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0'], ...(env ? { env } : {}) });
    assert.deepEqual({ ...s.env }, { ...want, ...Object.fromEntries(Object.keys(s.env).filter(k => !(k in want)).map(k => [k, s.env[k]])) });
    for (const [k, v] of Object.entries(want)) assert.equal(s.env[k], v, k);
  }
});

test('review 5 #7: large outputs skip the diff and show a preview; Copy/Download use the whole file', async () => {
  const fs = await import('node:fs');
  const { tooBigToHighlight, PLAIN_CHARS } = await import('../src/assets/highlight.js');
  assert.equal(tooBigToHighlight('x'.repeat(1000), 'y'.repeat(1000)), false);
  assert.equal(tooBigToHighlight('x'.repeat(PLAIN_CHARS / 2 + 1), 'y'.repeat(PLAIN_CHARS / 2)), true);
  assert.equal(tooBigToHighlight('x'.repeat(PLAIN_CHARS + 1)), true);
  // the 1.2 MB repro: 5000 docker github servers
  const many = {}; for (let i = 0; i < 5000; i++) many['s' + i] = { command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server', 'stdio'], env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'x'.repeat(60) } };
  const r = lockdown(JSON.stringify({ mcpServers: many }), rules);
  assert.ok(tooBigToHighlight(JSON.stringify(r.output, null, 2)));
  const ui = fs.readFileSync(new URL('../src/assets/lockdown-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /Diff skipped for large output; Copy\/Download still work\./);
  assert.match(ui, /data-full="\$\{id\}"/, 'Copy on a preview copies the stored full text');
  assert.match(ui, /files\.get\(full\.dataset\.full\)\.text/);
  assert.match(ui, /data-more-rows/);
});
