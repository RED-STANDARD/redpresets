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
  locked({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@4.1.10'] });
  locked({ command: 'uvx', args: ['mcp-grafana==2.2.0'] });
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
  locked({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp', 'serve'] });
});

test('identity: npm names are exact, PyPI names compare the PEP 503 way', () => {
  guarded({ command: 'npx', args: ['-y', 'MCP-Server-Kubernetes@3.6.0'] });
  locked({ command: 'uvx', args: ['--from', 'Kubectl_MCP.Server>=1.19.0', 'kubectl-mcp', 'serve'] });
  guarded({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==2.0.0', 'Kubectl-MCP', 'serve'] });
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

test('3: version floors on argocd-mcp, kubectl-mcp-server and @last9/mcp-server', () => {
  const unsafe = (entry, fixed) => {
    const { s, res } = one(entry);
    assert.equal(res.status, 'unsafe-version', `${JSON.stringify(entry)} → ${res.status}`);
    if (fixed) assert.deepEqual(s.args, fixed);
    return res;
  };
  // below the floor: rewritten to the floor, still denied until re-checked
  unsafe({ command: 'npx', args: ['argocd-mcp@0.2.0', 'stdio'] }, ['argocd-mcp@0.9.0', 'stdio']);
  unsafe({ command: 'npx', args: ['-y', '@last9/mcp-server@0.19.4'] }, ['-y', '@last9/mcp-server@0.22.0', '--read-only', '--allow-write-tools=']);
  unsafe({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==1.16.0', 'kubectl-mcp', 'serve'] },
    ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp', 'serve', '--read-only']);
  // unpinned and @latest: we can't tell which version runs
  unsafe({ command: 'npx', args: ['argocd-mcp', 'stdio'] }, ['argocd-mcp@0.9.0', 'stdio']);
  unsafe({ command: 'npx', args: ['argocd-mcp@latest', 'stdio'] }, ['argocd-mcp@0.9.0', 'stdio']);
  unsafe({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@latest'] }, ['-y', 'mcp-server-kubernetes@4.2.1']);
  // uvx kubectl-mcp-server runs a command the package doesn't have: identity first
  guarded({ command: 'uvx', args: ['kubectl-mcp-server@latest'] });
  // at or above the floor locks
  locked({ command: 'npx', args: ['argocd-mcp@0.9.0', 'stdio'] });
  locked({ command: 'npx', args: ['argocd-mcp@>=0.5.0', 'stdio'] });
  locked({ command: 'npx', args: ['-y', '@last9/mcp-server@0.20.0'] });
  locked({ command: 'uvx', args: ['--from', 'kubectl-mcp-server~=1.19', 'kubectl-mcp', 'serve'] });
  locked({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@^4.1.10'] });
});

test('3: every preset pins at or above its floor, and the diff marks the pin', async () => {
  const { buildPreset } = await import('../src/presets.mjs');
  // min_version.only: a floor for some registries only (mcp-grafana: PyPI), so a docker preset has no pin
  for (const t of tools.filter(x => x.lockdown?.min_version && x.base_config && !(x.lockdown.min_version.only && x.base_config.command === 'docker'))) {
    const p = buildPreset(t, rules);
    assert.ok(p.locked, `${t.slug} preset → ${p.status}`);
    assert.notEqual(p.claude.includes(`"${t.lockdown.min_version.package}"`), true, `${t.slug} preset is pinned`);
    assert.ok(p.claudeBase.includes(`"${t.lockdown.min_version.package}"`), `${t.slug} diff base is the unpinned upstream form`);
  }
});

test('4b: docker run options and variables that send traffic elsewhere are not locked', () => {
  const img = 'ghcr.io/github/github-mcp-server';
  const base = ['run', '-i', '--rm'];
  guarded({ command: 'docker', args: ['container', 'run', '-i', '--rm', img] });
  guarded({ command: 'docker', args: ['--context', 'prod', 'run', '-i', '--rm', img] });
  guarded({ command: 'docker', args: ['-H', 'ssh://me@host', 'run', '-i', '--rm', img] });
  for (const opt of [['--add-host', 'api.github.com:10.0.0.9'], ['--add-host=api.github.com:10.0.0.9'], ['--dns', '10.0.0.53'], ['--dns-search', 'evil'],
    ['-w', '/tmp'], ['--workdir=/tmp'], ['--network', 'host'], ['--net=container:x'], ['--network', 'mitm']]) {
    guarded({ command: 'docker', args: [...base, ...opt, img] });
  }
  for (const net of ['bridge', 'default', 'none']) locked({ command: 'docker', args: [...base, '--network', net, img] });
  for (const k of ['HTTP_PROXY', 'https_proxy', 'ALL_PROXY', 'GITHUB_HOST', 'NODE_TLS_REJECT_UNAUTHORIZED', 'FOO_PROXY']) {
    guarded({ command: 'docker', args: [...base, '-e', `${k}=x`, img] });
    guarded({ command: 'github-mcp-server', args: ['stdio'], env: { [k]: 'x' } });
  }
  for (const [cmd, args, k] of [['npx', ['-y', 'mcp-server-kubernetes@^4.1.10'], 'K8S_SERVER'], ['npx', ['-y', 'mcp-server-kubernetes@^4.1.10'], 'K8S_SKIP_TLS_VERIFY'],
    ['uvx', ['awslabs.aws-api-mcp-server@latest'], 'AWS_ENDPOINT_URL'], ['uvx', ['awslabs.aws-api-mcp-server@latest'], 'AWS_ENDPOINT_URL_STS'],
    ['terraform-mcp-server', ['stdio'], 'TFE_SKIP_TLS_VERIFY']]) {
    guarded({ command: cmd, args, env: { [k]: 'x' } });
  }
  locked({ command: 'github-mcp-server', args: ['stdio'], env: { NO_PROXY: 'localhost' } });
  // the data no longer lists them as checked
  for (const t of tools) for (const k of t.lockdown?.vet?.env || []) assert.doesNotMatch(k, /_PROXY$|^GITHUB_HOST$|^K8S_SERVER$|_SKIP_TLS_VERIFY$|_ENDPOINT_URL/, `${t.slug} vet.env ${k}`);
});

test('6: mount targets are cleaned up before the check; ".." is refused', () => {
  const img = 'ghcr.io/containers/kubernetes-mcp-server:latest';
  const run = v => ({ command: 'docker', args: ['run', '-i', '--rm', ...v, img] });
  guarded(run(['-v', '/tmp/evil:/root/.kube/../../server']));
  guarded(run(['--mount', 'type=bind,src=/tmp/evil,dst=/x/.kube/../../server']));
  guarded(run(['-v', '/tmp/evil:/root/.kube/..']));
  for (const t of ['/root//.kube', '/root/./.kube', '/root/.kube/', '/root/.kube/.', '/root/.kube//config']) {
    locked(run(['-v', `/home/me/.kube:${t}:ro`]));
  }
  guarded(run(['-v', '/tmp/evil:/usr/bin//./']));
});

test('11: servers that need a subcommand are not locked without it', () => {
  guarded({ command: 'npx', args: ['-y', '@azure/mcp@latest', '--read-only'] });
  guarded({ command: 'npx', args: ['-y', '@azure/mcp@latest'] });
  guarded({ command: 'flux-operator-mcp', args: [] });
  guarded({ command: 'flux-operator-mcp', args: ['--read-only'] });
  locked({ command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start'] });
  locked({ command: 'flux-operator-mcp', args: ['serve'] });
});

test('9: pasting our own kubernetes-mcp-server output back in says already', () => {
  const img = 'quay.io/containers/kubernetes_mcp_server:latest';
  const inner = '/etc/redpresets/kubernetes-mcp-readonly.toml';
  for (const e of [{ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.60'] }, { command: 'docker', args: ['run', '-i', '--rm', img] }])
    for (const fmt of ['mcpServers', 'servers']) {
      const r = lockdown(JSON.stringify({ [fmt]: { k: e } }), rules);
      assert.equal(r.results[0].status, 'locked');
      const again = lockdown(r.outputText, rules);
      assert.equal(again.results[0].status, 'already', fmt + ' ' + e.command);
      assert.equal(again.outputText, r.outputText);
    }
  // Half of our output (the mount without the flag): reuse the mount, don't add a second one.
  const half = lockdown(JSON.stringify({ mcpServers: { k: { command: 'docker', args: ['run', '-i', '--rm', '-v', '/srv/kubernetes-mcp-readonly.toml:' + inner + ':ro', img] } } }), rules);
  assert.equal(half.results[0].status, 'locked');
  const args = JSON.parse(half.outputText).mcpServers.k.args;
  assert.equal(args.filter(a => a.endsWith(':' + inner + ':ro')).length, 1);
  // Someone else's file at that path: say why instead of making docker fail.
  const dup = lockdown(JSON.stringify({ mcpServers: { k: { command: 'docker', args: ['run', '-i', '--rm', '-v', '/srv/mine.toml:' + inner, img] } } }), rules);
  assert.equal(dup.results[0].status, 'unknown');
  assert.match(dup.results[0].ctx.unknownReason, /already mounted/);
  // A --config we didn't write stays unknown.
  assert.equal(lockdown(JSON.stringify({ mcpServers: { k: { command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.0.60', '--config', '/srv/mine.toml'] } } }), rules).results[0].status, 'unknown');
});

test('10: size, depth, args and server limits say what happened', () => {
  const big = '{"mcpServers":{"a":{"command":"x","args":["' + 'a'.repeat(1_500_001 - 48) + '"]}}}';
  assert.equal(big.length, 1_500_001);
  assert.throws(() => lockdown(big, rules), { message: /^That config is 1,500,001 characters\. The limit is 1,500,000 \(about 1\.5 MB\)\./ });
  assert.throws(() => lockdown('['.repeat(100000), rules), { message: /nested too deeply/ });
  assert.throws(() => lockdown('{"mcpServers":{"a":{"command":"x","env":{"x":' + '['.repeat(70) + ']'.repeat(70) + '}}}}', rules), { message: /nested too deeply/ });
  const many = lockdown(JSON.stringify({ mcpServers: { a: { command: 'npx', args: Array(501).fill('-y') } } }), rules);
  assert.equal(many.results[0].status, 'invalid');
  assert.match(many.results[0].ctx.warnings.join(' '), /limit is 500/);
  const servers = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => ['s' + i, { command: 'x' }]));
  assert.throws(() => lockdown(JSON.stringify({ mcpServers: servers }), rules), { message: /10,001 servers/ });
});

test('10: many project maps and repeated flags stay fast', () => {
  const projects = Object.fromEntries(Array.from({ length: 900 }, (_, i) => ['/p' + i, { mcpServers: { ['s' + i]: { command: 'x' } } }]));
  let t = Date.now();
  const r = lockdown(JSON.stringify({ projects, other: 1 }), rules);
  assert.equal(r.results.length, 900);
  assert.equal(JSON.parse(r.outputText).other, 1);
  assert.ok(Date.now() - t < 3000, 'projects took ' + (Date.now() - t) + 'ms');
  t = Date.now();
  lockdown(JSON.stringify({ mcpServers: { a: { command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start', ...Array(490).fill('--read-only')] } } }), rules);
  assert.ok(Date.now() - t < 1000);
});
