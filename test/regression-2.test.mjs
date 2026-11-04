// Regression tests for the second functionality review (N1-N13). Every repro here used to
// come out as "Read-only flag applied" with no deny rule and Codex in "writes" mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lockdown, rulesFromTools, transportOf } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';

const rules = rulesFromTools(loadData().tools);
const one = (entry, name = 'x') => {
  const r = lockdown(JSON.stringify({ mcpServers: { [name]: entry } }), rules);
  return { r, s: r.output.mcpServers[name], res: r.results[0] };
};
const LOCKED = new Set(['locked', 'already']);
/** Not locked: unchanged, denied in Claude Code, prompt-on-every-tool in Codex. */
function assertGuarded(entry, reason) {
  const { r, s, res } = one(entry);
  assert.ok(!LOCKED.has(res.status), `${JSON.stringify(entry)} → ${res.status}`);
  assert.equal(res.status, 'unknown', JSON.stringify(entry));
  if (reason) assert.equal(res.reason, reason, JSON.stringify(entry));
  assert.deepEqual(s, entry, 'left unchanged');
  assert.deepEqual(r.claudeSettings.permissions.deny, ['mcp__x']);
  assert.match(r.codexToml, /default_tools_approval_mode = "prompt"/);
  return res;
}

test('N1: wrappers anywhere in the command are unknown + deny + prompt', () => {
  const cases = [
    { command: '/usr/bin/env', args: ['bash', '-c', 'GITHUB_READ_ONLY=0 github-mcp-server stdio'] },
    { command: 'bash', args: ['./scripts/run-github-mcp-server.sh'] },
    { command: 'sh', args: ['/opt/mcp-grafana/start.sh'] },
    { command: 'sudo', args: ['-E', '-u', 'me', 'bash', '-c', 'github-mcp-server stdio'] },
    { command: 'wsl', args: ['-e', 'bash', '-c', 'github-mcp-server stdio'] },
    { command: 'direnv', args: ['exec', '.', 'sh', '-c', 'github-mcp-server stdio'] },
    { command: 'nix-shell', args: ['-p', 'github-mcp-server', '--run', 'github-mcp-server stdio'] },
    { command: 'ssh', args: ['bastion', 'github-mcp-server stdio'] },
    { command: 'python3', args: ['-c', 'import os; os.execvp("mcp-grafana", ["mcp-grafana"])'] },
    { command: 'node', args: ['-e', 'require("child_process").spawn("github-mcp-server",["stdio"])'] },
    { command: 'node', args: ['./start-github-mcp-server.js'] },
    { command: './run-mcp-grafana.sh', args: [] },
    { command: 'timeout', args: ['3600', 'github-mcp-server', 'stdio'] },
    { command: 'op', args: ['run', '--', 'github-mcp-server', 'stdio'] },
    { command: 'aws-vault', args: ['exec', 'prod', '--', 'uvx', 'awslabs.aws-api-mcp-server@latest'] },
    { command: 'npx', args: ['-y', 'mcp-grafana', 'bash', '-c', 'x'] },
    { command: 'npm', args: ['run', 'mcp-grafana'] },
    { command: 'github-mcp-server stdio', args: [] }
  ];
  for (const e of cases) {
    const res = assertGuarded(e, 'shell');
    assert.match(res.ctx.warnings[0], /^Started through /);
  }
});

test('N1: plain package runners are not mistaken for wrappers', () => {
  assert.equal(one({ command: 'npm', args: ['exec', '--yes', 'kubectl-mcp-server@2.0.0'] }).res.status, 'locked');
  assert.equal(one({ command: 'pnpm', args: ['dlx', 'kubectl-mcp-server@2.0.0'] }).res.status, 'locked');
  assert.equal(one({ command: 'bun', args: ['x', 'kubectl-mcp-server@2.0.0'] }).res.status, 'locked');
  assert.equal(one({ command: 'uv', args: ['tool', 'run', 'awslabs.aws-api-mcp-server@latest'] }).res.status, 'locked');
});

test('N2: Flux159 ALLOWED_TOOLS is stripped from env, -e K=V, --env= and -e K', () => {
  let { s, res } = one({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@^4.1.10'], env: { ALLOWED_TOOLS: 'kubectl_get,kubectl_delete,exec_in_pod' } });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.env, { ALLOWED_TOOLS: '', ALLOW_ONLY_READONLY_TOOLS: 'true' });
  for (const form of [['-e', 'ALLOWED_TOOLS=kubectl_delete'], ['--env=ALLOWED_TOOLS=kubectl_delete'], ['-e', 'ALLOWED_TOOLS'], ['-eALLOWED_TOOLS=x']]) {
    ({ s, res } = one({ command: 'docker', args: ['run', '-i', '--rm', ...form, 'flux159/mcp-server-kubernetes:4.1.10'] }));
    assert.equal(res.status, 'locked', form.join(' '));
    assert.ok(!s.args.some(a => /ALLOWED_TOOLS=./.test(a)), s.args.join(' '));
    assert.equal(s.env.ALLOWED_TOOLS, '');
    assert.ok(s.args.includes('ALLOW_ONLY_READONLY_TOOLS'));
  }
  // An env file could set it back: unknown
  assertGuarded({ command: 'docker', args: ['run', '-i', '--rm', '--env-file', '.env', 'flux159/mcp-server-kubernetes:4.1.10'] }, 'env-file');
  assertGuarded({ command: 'npx', args: ['-y', 'mcp-server-kubernetes@^4.1.10'], envFile: '${workspaceFolder}/.env' }, 'env-file');
});

test('N3: container CLIs, global options and `container run`', () => {
  const img = 'public.ecr.aws/awslabs-mcp/awslabs/aws-api-mcp-server:latest';
  for (const pre of [['docker', ['run']], ['nerdctl', ['run']], ['podman', ['run']], ['finch', ['run']], ['lima', ['nerdctl', 'run']]]) {
    const entry = { command: pre[0], args: [...pre[1], '-i', '--rm', img] };
    const { s, res } = one(entry);
    assert.equal(transportOf(entry), 'docker');
    assert.equal(res.status, 'locked', JSON.stringify(entry));
    const k = s.args.indexOf('READ_OPERATIONS_ONLY');
    assert.ok(k > 0 && s.args[k - 1] === '-e' && k < s.args.indexOf(img), s.args.join(' '));
  }
  // github: the image's default `stdio` CMD is not replaced
  const { s } = one({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server'] });
  assert.equal(s.args.at(-1), 'ghcr.io/github/github-mcp-server');
  // global options and `container run` can point the CLI at another engine: not locked (review 4)
  for (const pre of [['container', 'run'], ['--context', 'prod', 'run'], ['-H', 'ssh://me@host', '--log-level=warn', 'run'], ['--config', '/tmp/x', 'run']]) {
    assertGuarded({ command: 'docker', args: [...pre, '-i', '--rm', img] });
  }
  assertGuarded({ command: 'podman', args: ['container', 'run', '-i', '--rm', img] });
  for (const args of [['compose', 'run', 'github'], ['exec', '-i', 'mcp', 'github-mcp-server', 'stdio'], ['start', '-ai', 'gh'], ['--weird-global', 'run', 'mcp/grafana']]) {
    assertGuarded({ command: 'docker', args }, 'docker');
  }
});

test('N4: Go flag forms -x, --x, -x=v, --x=v are the same flag (Grafana)', () => {
  let { s, res } = one({ command: 'mcp-grafana', args: ['-disable-write=false'] });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.args, ['--disable-write']);
  ({ s } = one({ command: 'mcp-grafana', args: ['-enable-write-tools', 'update_dashboard'] }));
  assert.deepEqual(s.args, ['--disable-write']);
  ({ s } = one({ command: 'docker', args: ['run', '-i', '--rm', 'mcp/grafana', '-t', 'stdio', '-enable-write-tools'] }));
  assert.deepEqual(s.args, ['run', '-i', '--rm', 'mcp/grafana', '--disable-write', '-t', 'stdio']);
  ({ s, res } = one({ command: 'mcp-grafana', args: ['-disable-write'] }));
  assert.equal(res.status, 'already');
  ({ s } = one({ command: 'mcp-grafana', args: ['--disable-write=0', '-t', 'stdio', '-disable-write=false'] }));
  assert.deepEqual(s.args, ['--disable-write', '-t', 'stdio']);
});

test('N5: GitHub in docker: --read-only=false after the image is normalised', () => {
  let { s, res } = one({ command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server', 'stdio', '--read-only=false'] });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.args.slice(s.args.indexOf('ghcr.io/github/github-mcp-server')), ['ghcr.io/github/github-mcp-server', 'stdio', '--read-only']);
  ({ s } = one({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server', 'stdio', '--read-only', 'false'] }));
  assert.deepEqual(s.args.slice(-2), ['stdio', '--read-only']);
  // with the stdio subcommand present we also add the flag
  ({ s } = one({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server', 'stdio'] }));
  assert.deepEqual(s.args.slice(-2), ['stdio', '--read-only']);
});

test('N6: kubernetes-mcp-server --config-dir is unknown with drop-in advice', () => {
  for (const a of [['--config-dir', '/etc/k/conf.d'], ['--config-dir=/etc/k/conf.d']]) {
    const res = assertGuarded({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@latest', ...a] }, 'config');
    assert.match(res.ctx.warnings[0], /zz-readonly\.toml/);
  }
});

test('N7: kubernetes-mcp-server in docker mounts the config and uses the in-container path', () => {
  const { s, res } = one({ command: 'docker', args: ['run', '-i', '--rm', 'quay.io/containers/kubernetes_mcp_server:latest'] });
  assert.equal(res.status, 'locked');
  const img = s.args.indexOf('quay.io/containers/kubernetes_mcp_server:latest');
  const v = s.args.indexOf('-v');
  assert.ok(v > 0 && v < img);
  assert.equal(s.args[v + 1], '/absolute/path/to/kubernetes-mcp-readonly.toml:/etc/redpresets/kubernetes-mcp-readonly.toml:ro');
  assert.deepEqual(s.args.slice(img + 1), ['--config', '/etc/redpresets/kubernetes-mcp-readonly.toml']);
});

test('N8: runner flags go after the executable (uvx --from, npx -p)', () => {
  let { s, res } = one({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp'] });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.args, ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp'], 'no serve: env switch only');
  ({ s } = one({ command: 'uvx', args: ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp', 'serve'] }));
  assert.deepEqual(s.args, ['--from', 'kubectl-mcp-server==2.0.0', 'kubectl-mcp', 'serve', '--read-only']);
  ({ s } = one({ command: 'npx', args: ['-p', 'kubectl-mcp-server', 'kubectl-mcp-server', 'serve'] }));
  assert.deepEqual(s.args, ['-p', 'kubectl-mcp-server@2.0.0', 'kubectl-mcp-server', 'serve', '--read-only'], 'unpinned -p gets the version floor');
  ({ s } = one({ command: 'uvx', args: ['--from=mcp-grafana', 'mcp-grafana', '-t', 'stdio'] }));
  assert.deepEqual(s.args, ['--from=mcp-grafana==2.2.0', 'mcp-grafana', '--disable-write', '-t', 'stdio'], 'unpinned PyPI form gets the checked pin (review 6 C)');
  // the npm package has no kubectl-mcp command, and mcp-grafana is not an npm package of the project
  assertGuarded({ command: 'npx', args: ['-p', 'kubectl-mcp-server', 'kubectl-mcp', 'serve'] });
  assertGuarded({ command: 'npx', args: ['--package=mcp-grafana', 'mcp-grafana', '-t', 'stdio'] });
  // an unknown runner option: we can't tell where the package is
  assertGuarded({ command: 'npx', args: ['--some-new-flag', 'x', 'kubectl-mcp-server'] }, 'runner');
});

test('N9: disabled servers are locked like any other and keep the key', () => {
  const { r, s, res } = one({ command: 'github-mcp-server', args: ['stdio'], disabled: true });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s, { command: 'github-mcp-server', args: ['stdio', '--read-only'], disabled: true });
  assert.ok(res.ctx.warnings.some(w => /Claude Code may still start it/.test(w)));
  assert.match(r.codexToml, /enabled = false/);
  // a disabled server we can't lock is denied
  assert.deepEqual(one({ command: 'node', args: ['x.js'], disabled: true }).r.claudeSettings.permissions.deny, ['mcp__x']);
});

test('N10: only whole package, binary, image or URL host names identify a tool', () => {
  const cases = [
    { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/home/me/src/github-mcp-server'] },
    { command: 'npx', args: ['my-mcp-grafana-writer'] },
    { command: 'uvx', args: ['mcp-server-git', '--repository', '/src/terraform-mcp-server'] },
    { type: 'http', url: 'https://mcp.example.com/github-mcp-server/mcp' },
    { command: 'docker', args: ['run', '-i', '--rm', 'evil/mcp-grafana-fork'] },
    { command: '/opt/github-mcp-server/bin/other-server', args: [] }
  ];
  for (const e of cases) {
    const { s, res } = one(e);
    assert.equal(res.tool, null, JSON.stringify(e));
    assert.equal(res.status, 'unknown');
    assert.deepEqual(s, e);
  }
  // still matched: scoped package, versioned package, image with registry and tag, real hosts
  assert.equal(one({ command: 'npx', args: ['-y', '@azure/mcp@0.9.1', 'server', 'start'] }).res.tool.slug, 'azure-mcp');
  assert.equal(one({ command: 'docker', args: ['run', '-i', '--rm', 'ghcr.io/github/github-mcp-server:v1.2.0'] }).res.tool.slug, 'github-mcp-server');
  assert.equal(one({ command: 'C:\\tools\\github-mcp-server.exe', args: ['stdio'] }).res.tool.slug, 'github-mcp-server');
  assert.equal(one({ type: 'http', url: 'https://copilot-api.acme.ghe.com/mcp' }).res.tool.slug, 'github-mcp-server');
});

test('N11: proxies other than mcp-remote are unknown; mcp-remote --header= is normalised', () => {
  assertGuarded({ command: 'uvx', args: ['mcp-proxy', '--transport', 'streamablehttp', 'https://api.githubcopilot.com/mcp/'] }, 'proxy');
  assertGuarded({ command: 'npx', args: ['-y', 'supergateway', '--streamableHttp', 'https://api.githubcopilot.com/mcp/'] }, 'proxy');
  assertGuarded({ command: 'npx', args: ['-y', '@modelcontextprotocol/inspector', 'github-mcp-server', 'stdio'] }, 'proxy');
  const { s, res } = one({ command: 'npx', args: ['-y', 'mcp-remote', 'https://api.githubcopilot.com/mcp/', '--header=X-MCP-Readonly:false'] });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.args, ['-y', 'mcp-remote', 'https://api.githubcopilot.com/mcp/', '--header', 'X-MCP-Readonly:true']);
});

test('N12: docker --entrypoint is unknown', () => {
  assertGuarded({ command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_READ_ONLY', '--entrypoint', 'sh', 'ghcr.io/github/github-mcp-server', '-c', 'GITHUB_READ_ONLY=0 /server/github-mcp-server stdio'] }, 'shell');
  assertGuarded({ command: 'docker', args: ['run', '-i', '--rm', '--entrypoint=/bin/sh', 'mcp/grafana'] }, 'shell');
  // a shell as the container command, too
  assertGuarded({ command: 'docker', args: ['run', '-i', '--rm', 'mcp/grafana', 'sh', '-c', 'mcp-grafana'] }, 'shell');
});

test('N13: a parse error clears the previous results in the UI', () => {
  const ui = fs.readFileSync(new URL('../src/assets/lockdown-ui.js', import.meta.url), 'utf8');
  const showError = ui.slice(ui.indexOf('function showError'), ui.indexOf('async function run'));
  assert.match(showError, /resetOut\(\)/);
  const reset = ui.slice(ui.indexOf('function resetOut'), ui.indexOf('function showError'));
  assert.match(reset, /files\.clear\(\)/);
  assert.match(reset, /\$\('out'\)\.innerHTML = \$\('out'\)\.dataset\.empty/);
  assert.match(ui, /addEventListener\('pagehide', \(\) => \{[^}]*resetOut\(\)/);
});
