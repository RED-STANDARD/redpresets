import test from 'node:test';
import assert from 'node:assert/strict';
import { lockdown, rulesFromTools, parseConfig, stripJsonc, findDuplicateKeys, transportOf, toCodexToml, claudeRule } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';

const rules = rulesFromTools(loadData().tools);
const run = servers => lockdown(JSON.stringify({ mcpServers: servers }), rules);
const one = entry => { const r = run({ x: entry }); return { r, s: r.output.mcpServers.x, res: r.results[0] }; };

test('JSONC: trailing commas inside strings are kept', () => {
  const src = '{"mcpServers": {"a": {"command": "x", "args": ["a,]", "b,}", ], }, }, // c\n}';
  const parsed = JSON.parse(stripJsonc(src));
  assert.deepEqual(parsed.mcpServers.a.args, ['a,]', 'b,}']);
  assert.equal(stripJsonc('{"u":"http://x/*y*/"}'), '{"u":"http://x/*y*/"}');
  assert.equal(stripJsonc('{"a":"\\"//"}'), '{"a":"\\"//"}');
  assert.deepEqual(JSON.parse(stripJsonc('[1, /* c */ 2, // d\n]')), [1, 2]);
  assert.throws(() => parseConfig('{"mcpServers": {} /* oops'), /never closed/);
});

test('BOM, empty and wrong-shape configs give clear errors', () => {
  assert.equal(Object.keys(parseConfig('\uFEFF{"mcpServers":{"a":{"command":"x"}}}').servers).length, 1);
  assert.throws(() => parseConfig('{"mcpServers": {}}'), /empty/);
  assert.throws(() => parseConfig('{}'), /No "mcpServers"/);
  assert.throws(() => parseConfig('{"mcpServers": []}'), /must be an object/);
  assert.throws(() => parseConfig('{"mcpServers": null}'), /must be an object/);
  assert.throws(() => parseConfig('[]'), /JSON object/);
  assert.throws(() => parseConfig('[mcp_servers.github]\nurl = "https://x"'), /TOML/);
  assert.equal(parseConfig('{"projects": {"/p": {"mcpServers": {"a": {"command": "x"}}}}}').maps[0].label, 'projects["/p"].mcpServers');
  assert.throws(() => parseConfig('x'.repeat(2_000_001)), /limit/);
});

test('duplicate server names are reported', () => {
  const src = '{"mcpServers": {"gh": {"command": "a"}, "gh": {"url": "https://api.githubcopilot.com/mcp/", "type": "http"}}}';
  assert.deepEqual(parseConfig(src).duplicates, ['gh']);
  const r = lockdown(src, rules);
  assert.equal(r.results.length, 1);
  assert.match(r.results[0].ctx.warnings[0], /more than once/);
  // nested duplicates (inside env) are not server duplicates
  assert.deepEqual(parseConfig('{"mcpServers": {"a": {"command": "x", "env": {"K": "1", "K": "2"}}}}').duplicates, []);
  assert.deepEqual(findDuplicateKeys('{"a":{"b":1,"b":2},"a":3}').map(d => d.key), ['b', 'a']);
});

test('"__proto__" as a server name does not pollute the output', () => {
  const r = lockdown('{"mcpServers": {"__proto__": {"command": "npx", "args": ["mcp-server-kubernetes"]}}}', rules);
  assert.ok(Object.hasOwn(r.output.mcpServers, '__proto__'));
  assert.equal(r.output.mcpServers.__proto__.env.ALLOW_ONLY_READONLY_TOOLS, 'true');
  assert.equal({}.env, undefined);
});

test('invalid entries are flagged, not crashed on or changed', () => {
  const r = run({
    str: 'npx thing', nul: null, nocmd: { env: {} },
    argstr: { command: 'npx', args: 'mcp-server-kubernetes' },
    argnum: { command: 'npx', args: ['eks-mcp-server', 3] },
    envarr: { command: 'npx', args: ['argocd-mcp'], env: ['MCP_READ_ONLY=true'] }
  });
  for (const x of r.results) assert.equal(x.status, 'invalid', x.name);
  assert.equal(r.output.mcpServers.argstr.args, 'mcp-server-kubernetes');
  assert.ok(r.claudeSettings.permissions.deny.includes('mcp__argstr'));
  assert.match(r.codexToml, /# Skipped "str"/);
});

test('transport detection respects "type"', () => {
  assert.equal(transportOf({ type: 'http', url: 'https://x' }), 'http');
  assert.equal(transportOf({ type: 'sse', url: 'https://x' }), 'http');
  assert.equal(transportOf({ type: 'streamable-http', url: 'https://x' }), 'http');
  assert.equal(transportOf({ command: 'podman', args: ['run', '-i', 'img'] }), 'docker');
  assert.equal(transportOf({ command: 'npx', args: ['-y', 'mcp-remote', 'https://api.githubcopilot.com/mcp/'] }), 'proxy');
});

test('remote servers: read-only header, case-insensitive', () => {
  const { s, res } = one({ type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { 'x-mcp-readonly': 'false' } });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.headers, { 'X-MCP-Readonly': 'true' });
  assert.equal(one({ type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { 'X-MCP-Readonly': 'TRUE' } }).res.status, 'already');
});

test('mcp-remote proxy gets the header as an argument, never a stdio flag', () => {
  const { s, res } = one({ command: 'npx', args: ['-y', 'mcp-remote', 'https://api.githubcopilot.com/mcp/'] });
  assert.equal(res.status, 'locked');
  assert.deepEqual(s.args.slice(-2), ['--header', 'X-MCP-Readonly:true']);
  assert.ok(!s.args.includes('--read-only'));
  assert.ok(!s.env);
});

test('a rule whose switches do not fit the transport is never "already read-only"', () => {
  // Argo CD's switch is an env var of the local server; a hosted URL cannot be locked by us.
  assert.equal(one({ type: 'http', url: 'https://argocd-mcp.example.com/mcp' }).res.status, 'no-readonly');
  // Same for a server only reachable through mcp-remote
  assert.equal(one({ command: 'npx', args: ['mcp-remote', 'https://argocd.example.com/mcp'] }).res.status, 'no-readonly');
  // A tool name in a URL *path* is not an identity: never "already", never locked
  for (const e of [{ type: 'http', url: 'https://example.com/mcp-grafana/mcp' }, { command: 'npx', args: ['mcp-remote', 'https://example.com/argocd-mcp'] }]) {
    const { res } = one(e);
    assert.equal(res.status, 'unknown');
    assert.equal(res.tool, null);
  }
});

test('args arrays: valued flags, duplicates and flag values', () => {
  // terraform --tools takes a value: removing it must not leave the value behind
  let { s } = one({ command: 'terraform-mcp-server', args: ['stdio', '--tools', 'create_run', '--toolsets', 'all'] });
  assert.deepEqual(s.args, ['stdio', '--toolsets=registry']);
  // --access-level given twice: the later copy is removed
  ({ s } = one({ command: 'mcp-kubernetes', args: ['--access-level', 'readonly', '--access-level=admin'] }));
  assert.deepEqual(s.args, ['--access-level', 'readonly']);
  // dangling flag with no value
  ({ s } = one({ command: 'mcp-kubernetes', args: ['--access-level'] }));
  assert.deepEqual(s.args, ['--access-level', 'readonly']);
  // grafana opt-back-in flags removed
  ({ s } = one({ command: 'mcp-grafana', args: ['--enable-query', '--enable-write-tools=query_sql'] }));
  assert.deepEqual(s.args, ['--disable-write']);
});

test('docker: inline -e KEY=value is corrected, not shadowed', () => {
  const { s } = one({ command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_READ_ONLY=0', 'ghcr.io/github/github-mcp-server'] });
  assert.deepEqual(s.args, ['run', '-i', '--rm', '-e', 'GITHUB_READ_ONLY=1', 'ghcr.io/github/github-mcp-server']);
});

test('min_version: v-prefixed and newer pins', () => {
  const w = e => one(e).res.ctx.warnings.join('\n');
  assert.match(w({ command: 'npx', args: ['mcp-server-kubernetes@v3.5.9'] }), /Pinned to 3\.5\.9/);
  assert.doesNotMatch(w({ command: 'npx', args: ['mcp-server-kubernetes@3.10.0'] }), /Pinned to|Make sure/);
});

test('Codex: env interpolation forms', () => {
  const t = toCodexToml({
    a: { command: 'x', env: { A: '${A}', B: '${env:OTHER}', C: '${C:-fallback}', D: 'Bearer ${TOKEN}', E: 'plain' } },
    h: { type: 'http', url: 'https://h/mcp', headers: { Authorization: 'Bearer ${env:TOK}', 'X-Org': '${ORG}', 'X-Mixed': 'id-${ID}', 'X-Static': 'yes' } }
  }, { modes: { h: 'prompt' } });
  assert.match(t, /env_vars = \["A", "B", "C"\]/);
  assert.match(t, /# export B \(your mcp\.json read it from \$\{OTHER\}\)/);
  assert.match(t, /# C: the default "fallback"/);
  assert.match(t, /# D mixes text/);
  assert.match(t, /\[mcp_servers\.a\.env\]\nD = "Bearer \$\{TOKEN\}"\nE = "plain"/);
  assert.match(t, /bearer_token_env_var = "TOK"/);
  assert.match(t, /\[mcp_servers\.h\.http_headers\]\nX-Mixed = "id-\$\{ID\}"\nX-Static = "yes"/);
  assert.match(t, /\[mcp_servers\.h\.env_http_headers\]\nX-Org = "ORG"/);
  assert.match(t, /\[mcp_servers\.h\][^[]*default_tools_approval_mode = "prompt"/);
  assert.doesNotMatch(t, /Authorization/);
  // names that are not bare TOML keys get quoted
  assert.match(toCodexToml({ 'my server.v2': { command: 'x' } }), /\[mcp_servers\."my server\.v2"\]/);
});

test('Claude permission rule names follow the documented rules', () => {
  assert.equal(claudeRule('github'), 'mcp__github');
  assert.equal(claudeRule('my.server'), 'mcp__my_server');
  assert.equal(claudeRule('my server'), 'mcp__my_server');
  assert.equal(claudeRule('reports__v2'), 'mcp__reports__v2__*');
  assert.equal(claudeRule('trailing_'), 'mcp__trailing___*');
});

test('Claude config: URL server without "type" gets a warning', () => {
  const { res } = one({ url: 'https://api.githubcopilot.com/mcp/' });
  assert.ok(res.ctx.warnings.some(w => w.includes('"type": "http"')));
  assert.equal(res.status, 'locked');
});

test('huge config stays fast and correct', () => {
  const servers = {};
  for (let i = 0; i < 5000; i++) servers['s' + i] = i % 2 ? { command: 'npx', args: ['argocd-mcp@latest', 'stdio'] } : { command: 'my-tool-' + i };
  const t0 = performance.now();
  const r = run(servers);
  const ms = performance.now() - t0;
  assert.equal(r.counts.locked, 2500);
  assert.equal(r.counts.unknown, 2500);
  assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms`);
});
