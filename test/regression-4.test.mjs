// Regression tests for the fourth functionality review. Each repro used to come out
// "locked" (or "already") while the program that runs was not the one we checked, or
// the switch we rely on was not there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lockdown, rulesFromTools, imageRef, vetEntry } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';

const tools = loadData().tools;
const rules = rulesFromTools(tools);
const one = (entry, name = 'x') => {
  const r = lockdown(JSON.stringify({ mcpServers: { [name]: entry } }), rules);
  return { r, s: r.output.mcpServers[name], res: r.results[0] };
};
const LOCKED = new Set(['locked', 'already']);
/** Not locked: unchanged, denied in Claude Code, prompt-on-every-tool in Codex. */
function guarded(entry, status = 'unknown') {
  const { r, s, res } = one(entry);
  assert.equal(res.status, status, `${JSON.stringify(entry)} → ${res.status}`);
  assert.deepEqual(s, entry, 'left unchanged');
  assert.deepEqual(r.claudeSettings.permissions.deny, ['mcp__x']);
  assert.match(r.codexToml, /default_tools_approval_mode = "prompt"/);
  return res;
}
const locked = entry => {
  const { s, res } = one(entry);
  assert.ok(LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status}`);
  return s;
};

test('1: a name only counts on the registry it was verified on', () => {
  guarded({ command: 'uvx', args: ['mcp-server-kubernetes@latest'] });
  guarded({ command: 'uvx', args: ['mcp-server-kubernetes==3.6.0'] });
  guarded({ command: 'npx', args: ['-y', 'terraform-mcp-server@0.13.0'], env: { TFC_TOKEN: 'x' } });
  guarded({ command: 'npx', args: ['-y', 'mcp-grafana'] });
  guarded({ command: 'pipx', args: ['run', 'kubernetes-mcp-server-evil'] });
  // the verified forms still lock
  locked({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@3.6.0'] });
  locked({ command: 'uvx', args: ['mcp-grafana'] });
  locked({ command: 'uvx', args: ['kubernetes-mcp-server@0.0.60'] });
  locked({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.60'] });
});

test('2: names nobody verified are unknown', () => {
  guarded({ command: 'npx', args: ['-y', 'aap-mcp-server'] });
  guarded({ command: 'npx', args: ['-y', 'mcp-grafana'] });
  guarded({ command: 'npx', args: ['-y', 'flux-operator-mcp', 'serve'] });
  guarded({ command: 'npx', args: ['-y', 'mcp-k8s-go'] });
  guarded({ command: 'npx', args: ['-y', 'last9-mcp-server'] });
  guarded({ command: 'uvx', args: ['pagerduty-mcp-server'] });
  guarded({ command: 'npx', args: ['-y', 'signoz-mcp-server'] });
  // uvx runs the command named after the package; kubectl-mcp-server's commands are
  // kubectl-mcp and kubectl-mcp-serve, so this would not start the server we checked
  guarded({ command: 'uvx', args: ['kubectl-mcp-server', 'serve'] });
  locked({ command: 'uvx', args: ['--from', 'kubectl-mcp-server', 'kubectl-mcp', 'serve'] });
});

test('identity: npm names are exact, PyPI names compare the PEP 503 way', () => {
  guarded({ command: 'npx', args: ['-y', 'MCP-Server-Kubernetes@3.6.0'] });
  locked({ command: 'uvx', args: ['--from', 'Kubectl_MCP.Server', 'kubectl-mcp', 'serve'] });
  guarded({ command: 'uvx', args: ['--from', 'kubectl-mcp-server', 'Kubectl-MCP', 'serve'] });
});

test('4: images match registry/namespace/repo exactly', () => {
  for (const image of ['attacker/argocd-mcp:latest', 'docker.io/attacker/argocd-mcp', 'evil.example.com/github/github-mcp-server',
    'ghcr.io/attacker/github/github-mcp-server', 'localhost:5000/flux159/mcp-server-kubernetes:3.6.0', 'evil.io/x/mcp/grafana',
    'ghcr.io.evil.com/github/github-mcp-server', 'ghcr.io:443/github/github-mcp-server',
    'ghcr.io/GitHub/github-mcp-server', 'github-mcp-server', 'mcp-grafana', 'ghcr.io/github/github-mcp-server\u00a0'])
    guarded({ command: 'docker', args: ['run', '-i', '--rm', image, 'stdio'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server', 'stdio'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/argoproj-labs/mcp-for-argocd:0.3.0'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'grafana/mcp-grafana', '-t', 'stdio'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'index.docker.io/grafana/mcp-grafana', '-t', 'stdio'] });
  locked({ command: 'docker', args: ['run', '-i', '--rm', 'mcp/grafana', '-t', 'stdio'] });
  assert.equal(imageRef('grafana/mcp-grafana:1.2@sha256:' + 'a'.repeat(64)).ref, 'docker.io/grafana/mcp-grafana');
  assert.equal(imageRef('busybox').ref, 'docker.io/library/busybox');
  assert.equal(imageRef('localhost:5000/x').host, 'localhost:5000');
  assert.equal(imageRef('Grafana/mcp-grafana'), null);
});

test('7: a direct command is a bare documented name or a documented absolute path', () => {
  for (const command of ['/tmp/evil/github-mcp-server', './github-mcp-server', 'GitHub-MCP-Server', 'github-mcp-server\u00a0',
    ' github-mcp-server', 'github-mcp-server ', 'C:\\tools\\github-mcp-server.exe', '../bin/mcp-grafana'])
    guarded({ command, args: ['stdio'] });
  locked({ command: 'github-mcp-server', args: ['stdio'] });
  locked({ command: 'github-mcp-server.exe', args: ['stdio'] });
});

test('every rule has a verified identity, and only that identity drives matching', () => {
  for (const t of tools.filter(t => t.lockdown)) {
    const id = t.lockdown.identity;
    assert.ok(id && /^\d{4}-\d{2}-\d{2}$/.test(id.verified) && id.source_repo, t.slug);
    for (const f of id.forms) assert.ok(f.evidence, `${t.slug} ${f.name}`);
    for (const k of ['packages', 'bins', 'images']) assert.ok(!(k in (t.lockdown.ids || {})), `${t.slug}: legacy ids.${k}`);
  }
  // forms with no package/image/command are URL-only: nothing local can claim them
  const urlOnly = tools.filter(t => t.lockdown && !t.lockdown.identity.forms.length).map(t => t.slug);
  for (const slug of urlOnly) {
    const rule = rules.find(r => r.slug === slug);
    assert.deepEqual([rule.ids.npm, rule.ids.pypi, rule.ids.oci, rule.ids.exe], [[], [], [], []], slug);
  }
});
