import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { lockdown, rulesFromTools, parseConfig, stripJsonc } from '../src/assets/lockdown.js';
import { loadData, ROOT } from '../src/data.mjs';

const rules = rulesFromTools(loadData().tools);
const sample = f => fs.readFileSync(path.join(ROOT, 'test/samples', f), 'utf8');
const byName = (r, n) => r.results.find(x => x.name === n);

test('mixed Claude Code config', () => {
  const r = lockdown(sample('claude-mixed.mcp.json'), rules);
  const s = r.output.mcpServers;

  // Grafana in docker: --disable-write goes after the image (server args)
  assert.equal(s.grafana.args.at(-1), '--disable-write');
  assert.equal(byName(r, 'grafana').status, 'locked');

  // Remote GitHub: read-only header, auth header kept
  assert.equal(s.github.headers['X-MCP-Readonly'], 'true');
  assert.equal(s.github.headers.Authorization, 'Bearer ${GITHUB_PAT}');

  // Flux159 pinned below the CVE fix: read-only env + upgrade warning
  assert.equal(s.k8s.env.ALLOW_ONLY_READONLY_TOOLS, 'true');
  assert.ok(byName(r, 'k8s').ctx.warnings.some(w => w.includes('3.6.0') && w.includes('3.5.2')));

  // containers/kubernetes-mcp-server: old flag removed, TOML config added
  assert.ok(!s.kubernetes.args.includes('--read-only'));
  assert.deepEqual(s.kubernetes.args.slice(-2), ['--config', './kubernetes-mcp-readonly.toml']);
  assert.ok(r.files.some(f => f.content.includes('read_only = true')));

  // Terraform: toolsets replaced, write env and its docker -e removed
  assert.ok(s.terraform.args.includes('--toolsets=registry'));
  assert.ok(!s.terraform.args.includes('--toolsets=all'));
  assert.ok(!('ENABLE_TF_OPERATIONS' in s.terraform.env));
  assert.ok(!s.terraform.args.includes('ENABLE_TF_OPERATIONS'));

  // AWS API: env set, existing env kept
  assert.equal(s.aws.env.READ_OPERATIONS_ONLY, 'true');
  assert.equal(s.aws.env.AWS_PROFILE, 'prod-admin');

  // EKS: write + sensitive flags stripped
  assert.deepEqual(s.eks.args, ['awslabs.eks-mcp-server@latest']);

  // Azure mcp-kubernetes: admin → readonly
  assert.deepEqual(s.aks.args, ['--access-level', 'readonly']);

  // No read-only mode, deprecated, read-by-design, unknown
  assert.equal(byName(r, 'cloudflare-workers').status, 'no-readonly');
  assert.equal(byName(r, 'circleci').status, 'deprecated');
  assert.equal(byName(r, 'prometheus').status, 'readonly');
  assert.equal(byName(r, 'my-internal-tool').status, 'unknown');

  // Claude deny list covers what we could not lock
  assert.deepEqual(r.claudeSettings.permissions.deny.sort(), ['mcp__circleci', 'mcp__cloudflare-workers', 'mcp__my-internal-tool']);

  // Input is not mutated
  assert.ok(JSON.parse(sample('claude-mixed.mcp.json')).mcpServers.eks.args.includes('--allow-write'));
});

test('Cursor JSONC config with local GitHub in docker', () => {
  const r = lockdown(sample('cursor-jsonc.mcp.json'), rules);
  const s = r.output.mcpServers;
  const img = s.github.args.indexOf('ghcr.io/github/github-mcp-server');
  const e = s.github.args.indexOf('GITHUB_READ_ONLY');
  assert.ok(e > 0 && e < img, 'GITHUB_READ_ONLY must be passed before the image');
  assert.equal(s.github.env.GITHUB_READ_ONLY, '1');
  assert.equal(s.argocd.env.MCP_READ_ONLY, 'true');
  assert.equal(byName(r, 'grafana').status, 'already');
  assert.deepEqual(s.grafana.args, ['--disable-write']);
});

test('VS Code "servers" format is preserved', () => {
  const r = lockdown(sample('vscode-servers.json'), rules);
  assert.ok(r.output.servers);
  assert.equal(byName(r, 'github').status, 'already');
  assert.deepEqual(r.output.servers.flux.args, ['serve', '--read-only']);
  assert.equal(r.output.servers.last9.env.LAST9_MCP_READ_ONLY, 'true');
});

test('Codex TOML output is well-formed', () => {
  const r = lockdown(sample('claude-mixed.mcp.json'), rules);
  const t = r.codexToml;
  assert.match(t, /\[mcp_servers\.github\]\nurl = "https:\/\/api\.githubcopilot\.com\/mcp\/"\nbearer_token_env_var = "GITHUB_PAT"/);
  assert.match(t, /\[mcp_servers\.github\.http_headers\]\nX-MCP-Readonly = "true"/);
  assert.match(t, /\[mcp_servers\.aws\.env\]\nAWS_PROFILE = "prod-admin"\nREAD_OPERATIONS_ONLY = "true"/);
  assert.match(t, /\[mcp_servers\.cloudflare-workers\]/);
  // ${VAR} placeholders are forwarded, not written literally
  assert.match(t, /\[mcp_servers\.grafana\]\n# export GRAFANA_SERVICE_ACCOUNT_TOKEN .*\ncommand = "docker"\nargs = .*\nenv_vars = \["GRAFANA_SERVICE_ACCOUNT_TOKEN"\]/);
  assert.ok(!t.includes('"${GRAFANA_TOKEN}"'));
  assert.match(t, /\[mcp_servers\.grafana\.env\]\nGRAFANA_URL = "http:\/\/localhost:3000"\n\n/);
  // removed credentials stay removed
  assert.ok(!/TFE_TOKEN/.test(t.split('[mcp_servers.terraform]')[1].split('[mcp_servers.aws]')[0]));
  // every server table sets the approval mode before any sub-table:
  // "writes" for servers we locked, "prompt" (ask every time) for the rest
  const status = Object.fromEntries(r.results.map(x => [x.name, x.status]));
  for (const block of t.split(/\n(?=\[mcp_servers\.[^.\]]+\]\n)/).filter(b => b.startsWith('[mcp_servers'))) {
    const name = block.match(/^\[mcp_servers\.([^\]]+)\]/)[1];
    const head = block.split(/\n\n\[/)[0];
    const want = ['locked', 'already', 'readonly'].includes(status[name]) ? 'writes' : 'prompt';
    assert.match(head, new RegExp(`default_tools_approval_mode = "${want}"`), name);
  }
  // deprecated servers are switched off in Codex
  assert.match(t.split('[mcp_servers.circleci]')[1].split('\n\n')[0], /enabled = false/);
});

test('bad input gives friendly errors', () => {
  assert.throws(() => parseConfig(''), /Paste/);
  assert.throws(() => parseConfig('{nope'), /not valid JSON/);
  assert.throws(() => parseConfig('{"foo": 1}'), /mcpServers/);
  assert.equal(stripJsonc('{"a":"// not a comment",}'), '{"a":"// not a comment"}');
});

test('every tool rule is matched by its own base config', () => {
  for (const t of loadData().tools) {
    if (!t.base_config || !t.lockdown) continue;
    const r = lockdown(JSON.stringify({ mcpServers: { x: t.base_config } }), rules);
    assert.equal(r.results[0].tool?.slug, t.slug, `base config of ${t.slug} identified as ${r.results[0].tool?.slug}`);
  }
});
