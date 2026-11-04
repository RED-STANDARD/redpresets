// One test per bug from the pre-launch functionality review,
// using the repro from the report. The rule: never say "applied" when we can't be sure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lockdown, lockServer, rulesFromTools, dockerImageIndex, claudeRule, ENGINE_VERSION } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';

const rules = rulesFromTools(loadData().tools);
const one = (entry, name = 'x', opts) => lockServer(name, entry, rules, opts);
const run = servers => lockdown(JSON.stringify({ mcpServers: servers }), rules);
const NOT_SAFE = ['unknown', 'no-readonly', 'unsafe-version'];

test('B1: shell wrappers are unknown + deny + Codex prompt', () => {
  const cases = [
    { command: 'sh', args: ['-c', 'npx -y @azure/mcp@latest server start'] },
    { command: 'bash', args: ['-lc', 'github-mcp-server stdio'] },
    { command: '/bin/zsh', args: ['-c', 'mcp-grafana'] },
    { command: 'dash', args: ['-c', 'mcp-grafana'] },
    { command: 'cmd', args: ['/c', 'npx', '-y', '@azure/mcp@latest', 'server', 'start'] },
    { command: 'cmd.exe', args: ['/C', 'mcp-grafana'] },
    { command: 'powershell', args: ['-Command', 'mcp-grafana'] },
    { command: 'pwsh', args: ['-c', 'mcp-grafana'] },
    { command: 'env', args: ['-S', 'GITHUB_READ_ONLY=0 github-mcp-server stdio'] },
  ];
  for (const c of cases) {
    const r = run({ az: c });
    const res = r.results[0];
    assert.equal(res.status, 'unknown', JSON.stringify(c));
    assert.equal(res.reason, 'shell');
    assert.deepEqual(r.output.mcpServers.az, c, 'left unchanged');
    assert.deepEqual(r.claudeSettings.permissions.deny, ['mcp__az']);
    assert.match(r.codexToml, /default_tools_approval_mode = "prompt"/);
  }
});

test('B2: flags go before the first positional argument', () => {
  const { entry, result } = one({ command: 'mcp-grafana', args: ['--enable-write-tools', 'update_dashboard'] });
  assert.deepEqual(entry.args, ['--disable-write'], 'write-tools value removed with its flag');
  assert.equal(result.status, 'locked');
  // A stray positional is not a shape we know: unknown, unchanged (allowlist gate).
  const g = one({ command: 'mcp-grafana', args: ['-t', 'stdio', 'extra-positional'] });
  assert.equal(g.result.status, 'unknown');
  assert.deepEqual(g.entry.args, ['-t', 'stdio', 'extra-positional']);
  // azure: after the subcommand, not after a stray positional
  const a = one({ command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start', '--namespace', 'storage'] }).entry;
  assert.deepEqual(a.args, ['-y', '@azure/mcp@latest', 'server', 'start', '--read-only', '--namespace', 'storage']);
  // npx's own flags before the package are not touched or mistaken for the server's
  const f = one({ command: 'npx', args: ['--yes', 'kubectl-mcp-server@2.0.0', 'serve'] }).entry;
  assert.deepEqual(f.args, ['--yes', 'kubectl-mcp-server@2.0.0', 'serve', '--read-only']);
});

test('B2: docker value flags (full table) and unknown docker options fail closed', () => {
  const img = ['run', '-i', '--rm', '--security-opt', 'no-new-privileges', '--hostname', 'h', '--cap-drop', 'ALL', '--memory', '512m', '--user', '1000', '--log-driver', 'none', 'grafana/mcp-grafana', '-t', 'stdio'];
  assert.equal(dockerImageIndex(img), img.indexOf('grafana/mcp-grafana'));
  const { entry, result } = one({ command: 'docker', args: img });
  assert.equal(entry.args[img.indexOf('grafana/mcp-grafana') + 1], '--disable-write');
  assert.equal(result.status, 'locked');
  assert.equal(dockerImageIndex(['run', '-it', '-eFOO=1', '-p8080:80', 'img']), 4);
  // unknown option that might take a value: we can't find the image → unknown, unchanged
  const u = one({ command: 'docker', args: ['run', '--some-new-flag', 'value', 'grafana/mcp-grafana'] });
  assert.equal(u.result.status, 'unknown');
  assert.equal(u.result.reason, 'docker');
  assert.equal(run({ g: { command: 'docker', args: ['run', '--some-new-flag', 'value', 'grafana/mcp-grafana'] } }).claudeSettings.permissions.deny[0], 'mcp__g');
  // podman too, with the full image name (it may resolve short names on other registries)
  assert.equal(one({ command: 'podman', args: ['run', '-i', '--rm', 'docker.io/grafana/mcp-grafana'] }).result.status, 'locked');
  assert.equal(one({ command: 'podman', args: ['run', '-i', '--rm', 'grafana/mcp-grafana'] }).result.status, 'unknown');
});

test('B3: last9 allow-write flags are removed and the env set safe', () => {
  const { entry, result } = one({ command: 'npx', args: ['-y', '@last9/mcp-server@0.22.0', '--allow-write-tools', 'create_alert'],
    env: { LAST9_MCP_ALLOW_WRITE_TOOLS: 'x', LAST9_ALLOW_WRITE_TOOLS: 'y', LAST9_READ_ONLY: 'false', LAST9_API_TOKEN: 't' } });
  assert.deepEqual(entry.args, ['-y', '@last9/mcp-server@0.22.0', '--read-only', '--allow-write-tools=']);
  assert.deepEqual(entry.env, { LAST9_API_TOKEN: 't', LAST9_READ_ONLY: 'true', LAST9_MCP_READ_ONLY: 'true', LAST9_ALLOW_WRITE_TOOLS: '', LAST9_MCP_ALLOW_WRITE_TOOLS: '' });
  assert.equal(result.status, 'locked');
  // Unpinned: the write flag goes and the version floor is pinned.
  assert.deepEqual(one({ command: 'npx', args: ['-y', '@last9/mcp-server', '--allow-write-tools=create_alert'] }).entry.args, ['-y', '@last9/mcp-server@>=0.20.0', '--read-only', '--allow-write-tools=']);
});

test('M1: grafana --enable-write-tools with a space-separated value', () => {
  const { entry } = one({ command: 'docker', args: ['run', '-i', '--rm', 'mcp/grafana', '--enable-write-tools', 'update_dashboard', '-t', 'stdio'] });
  assert.deepEqual(entry.args, ['run', '-i', '--rm', 'mcp/grafana', '--disable-write', '-t', 'stdio']);
});

test('M2: mcp-server-kubernetes below 3.6.0, docker tags and prereleases are unsafe-version', () => {
  for (const pin of ['mcp-server-kubernetes@3.5.2', 'mcp-server-kubernetes@3.6.0-beta.1', 'mcp-server-kubernetes', 'mcp-server-kubernetes@^3.5.0', 'mcp-server-kubernetes@3.6.0', 'mcp-server-kubernetes@4.1.9', 'mcp-server-kubernetes@^4']) {
    const r = run({ k8s: { command: 'npx', args: ['-y', pin] } });
    const res = r.results[0];
    assert.equal(res.status, 'unsafe-version', pin);
    assert.deepEqual(r.output.mcpServers.k8s.args, ['-y', 'mcp-server-kubernetes@>=4.1.10'], 'pin rewritten');
    assert.deepEqual(r.claudeSettings.permissions.deny, ['mcp__k8s']);
    assert.match(r.codexToml, /"prompt"/);
  }
  const d = run({ k8s: { command: 'docker', args: ['run', '-i', '--rm', 'flux159/mcp-server-kubernetes:3.5.2'] } });
  assert.equal(d.results[0].status, 'unsafe-version');
  assert.match(d.results[0].ctx.warnings[0], /image tag/);
  for (const ok of ['mcp-server-kubernetes@4.1.10', 'mcp-server-kubernetes@^4.1.10', 'mcp-server-kubernetes@>=4.1.10', 'mcp-server-kubernetes@4.2.1']) {
    assert.equal(one({ command: 'npx', args: ['-y', ok] }).result.status, 'locked', ok);
  }
  // untagged docker image: force a fresh pull so an old local copy isn't used
  const u = one({ command: 'docker', args: ['run', '-i', '--rm', 'flux159/mcp-server-kubernetes'] });
  assert.ok(u.entry.args.includes('--pull=always'));
  assert.equal(u.result.status, 'locked');
});

test('M3: kubectl-mcp-server conflicting destructive flags are stripped; --read-only added', () => {
  for (const args of [['-y', 'kubectl-mcp-server@2.0.0', '--confirm-destructive'], ['-y', 'kubectl-mcp-server@2.0.0', '--disable-destructive=false']]) {
    const { entry } = one({ command: 'npx', args });
    // --read-only only exists on `serve`; without it the env switch does the work.
    assert.deepEqual(entry.args, ['-y', 'kubectl-mcp-server@2.0.0']);
    assert.equal(entry.env.MCP_SAFETY_MODE, 'read-only');
  }
});

test('M4: kubernetes-mcp-server with its own --config is unknown + deny; generated path is absolute', () => {
  const r = run({ k: { command: 'npx', args: ['-y', 'kubernetes-mcp-server@latest', '--config', '/etc/k.toml'] } });
  assert.equal(r.results[0].status, 'unknown');
  assert.match(r.results[0].ctx.warnings[0], /can't see/);
  assert.deepEqual(r.claudeSettings.permissions.deny, ['mcp__k']);
  const c = one({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@latest'] }, 'k', { client: 'cursor' }).entry;
  assert.ok(c.args.includes('${workspaceFolder}/kubernetes-mcp-readonly.toml'));
  const v = lockdown(JSON.stringify({ servers: { k: { command: 'kubernetes-mcp-server' } } }), rules);
  assert.ok(v.output.servers.k.args.includes('${workspaceFolder}/kubernetes-mcp-readonly.toml'), 'VS Code format');
  const q = one({ command: 'docker', args: ['run', '-i', '--rm', 'quay.io/containers/kubernetes_mcp_server:latest'] });
  assert.equal(q.result.tool.slug, 'kubernetes-mcp-server');
  // snippet only uses documented keys (upstream loader rejects unknown keys)
  const snip = r.results[0].tool && loadData().tools.find(t => t.slug === 'kubernetes-mcp-server').lockdown.actions.find(a => a.type === 'toml_config').snippet;
  const keys = [...snip.matchAll(/^([a-z_]+)\s*=/gm)].map(m => m[1]);
  for (const k of keys) assert.ok(['read_only', 'group', 'version', 'kind'].includes(k), k);
  assert.match(snip, /^\[\[denied_resources\]\]$/m);
});

test('M5: explicit false is rewritten, not "already"', () => {
  const a = one({ command: 'npx', args: ['-y', '@azure/mcp@latest', 'server', 'start', '--read-only', 'false'] });
  assert.deepEqual(a.entry.args, ['-y', '@azure/mcp@latest', 'server', 'start', '--read-only']);
  assert.equal(a.result.status, 'locked');
  assert.ok(a.result.ctx.warnings.some(w => w.includes('ambiguous')));
  const f = one({ command: 'flux-operator-mcp', args: ['serve', '--read-only=false'] });
  assert.deepEqual(f.entry.args, ['serve', '--read-only']);
  assert.equal(f.result.status, 'locked');
  for (const v of ['0', 'no']) assert.deepEqual(one({ command: 'flux-operator-mcp', args: ['serve', `--read-only=${v}`] }).entry.args, ['serve', '--read-only']);
  assert.equal(one({ command: 'flux-operator-mcp', args: ['serve', '--read-only=true'] }).result.status, 'already');
  const g = one({ command: 'github-mcp-server', args: ['stdio', '--read-only', 'false'] });
  assert.deepEqual(g.entry.args, ['stdio', '--read-only']);
  // minor 3: mcp-k8s-go --mask-secrets false (space form)
  assert.deepEqual(one({ command: 'mcp-k8s-go', args: ['--mask-secrets', 'false'] }).entry.args, ['--readonly']);
});

test('M6: tools without a preset are not counted as read-only; by-name read-only still prompts', () => {
  for (const s of ['aap-mcp-server', 'holmesgpt', 'mcp-helm', 'trivy-mcp']) {
    const t = loadData().tools.find(x => x.slug === s);
    assert.equal(t.base_config, null);
    assert.equal(t.labels.preset_class, null, s);
  }
  assert.equal(loadData().tools.find(x => x.slug === 'holmesgpt').labels.default_class, 'write');
  const r = run({ k8sgpt: { command: 'k8sgpt', args: ['serve', '--mcp'] } });
  assert.equal(r.results[0].status, 'readonly');
  assert.match(r.codexToml, /"prompt"/);
  assert.deepEqual(r.claudeSettings.permissions.ask, ['mcp__k8sgpt']);
});

test('M7: common install forms are recognised', () => {
  assert.equal(one({ command: 'docker', args: ['run', '-i', '--rm', 'mcp/grafana'] }).result.tool.slug, 'mcp-grafana');
  assert.equal(one({ command: 'docker', args: ['run', '-i', '--rm', 'docker.io/mcp/grafana:latest'] }).result.tool.slug, 'mcp-grafana');
  assert.equal(one({ command: 'docker', args: ['run', '-i', '--rm', 'quay.io/containers/kubernetes_mcp_server'] }).result.tool.slug, 'kubernetes-mcp-server');
  const h = one({ type: 'http', url: 'https://argocd-mcp.internal.example.com/mcp' });
  assert.equal(h.result.tool.slug, 'argocd-mcp');
  assert.equal(h.result.status, 'no-readonly', 'env switch must be set where the server runs');
});

test('minor 1: jenkins / datadog are not matched by substring', () => {
  assert.equal(one({ command: 'node', args: ['my-jenkins-notes-mcp'] }).result.tool, null);
  assert.equal(one({ command: 'node', args: ['datadog-notes.js'] }).result.tool, null);
  assert.equal(one({ type: 'http', url: 'https://jenkins.example.com/mcp-server/mcp' }).result.tool.slug, 'jenkins-mcp-plugin');
  assert.equal(one({ type: 'http', url: 'https://mcp.datadoghq.com/v1/mcp' }).result.tool.slug, 'datadog-mcp');
});

test('minor 2: docker --env=K=V and -eK=V are fixed in place', () => {
  for (const form of [['--env=GITHUB_READ_ONLY=0'], ['-eGITHUB_READ_ONLY=0'], ['-e', 'GITHUB_READ_ONLY=0'], ['--env', 'GITHUB_READ_ONLY=false']]) {
    const { entry } = one({ command: 'docker', args: ['run', '-i', '--rm', ...form, 'ghcr.io/github/github-mcp-server'] });
    const flat = entry.args.join(' ');
    assert.ok(!/GITHUB_READ_ONLY=(0|false)/.test(flat), flat);
    assert.equal((flat.match(/GITHUB_READ_ONLY/g) || []).length, 1, 'one copy, not two: ' + flat);
  }
});

test('minor 4: empty env left by remove_env is dropped', () => {
  const { entry } = one({ command: 'terraform-mcp-server', env: { ENABLE_TF_OPERATIONS: 'true' } });
  assert.equal(entry.env, undefined);
});

test('minor 5: TOML escapes DEL and control characters', () => {
  const r = run({ x: { command: 'node', args: ['a\u007fb', 'c\u0001d', 'e\ud800'] } });
  assert.match(r.codexToml, /"a\\u007Fb"/);
  assert.match(r.codexToml, /"c\\u0001d"/);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.codexToml));
});

test('minor 6: Claude rule collisions are warned about', () => {
  const r = run({ 'my.db': { command: 'a' }, my_db: { command: 'b' } });
  assert.equal(claudeRule('my.db'), claudeRule('my_db'));
  assert.ok(r.results.every(x => x.ctx.warnings.some(w => w.includes('same server'))));
});

test('engine version is exported for the UI stale-cache check', () => {
  assert.equal(typeof ENGINE_VERSION, 'number');
});

test('nothing outside the fixed statuses is reported as applied', () => {
  // a fuzz of hostile-but-plausible entries must never produce "locked"/"already" without a change we can name
  const hostile = [
    { command: 'sh', args: ['-c', 'mcp-grafana --disable-write'] },
    { command: 'docker', args: ['run', '--weird', 'x', 'grafana/mcp-grafana'] },
    { command: 'npx', args: ['-y', 'mcp-server-kubernetes@3.0.0'] },
    { command: 'npx', args: ['-y', 'kubernetes-mcp-server', '--config=/tmp/x.toml'] },
  ];
  for (const h of hostile) assert.ok(NOT_SAFE.includes(one(h).result.status), JSON.stringify(h));
});
