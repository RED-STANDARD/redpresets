// Property test: whatever we paste, a server is only reported locked ("Read-only flag
// applied") when its output entry passes the strict allowlist vet and carries no known
// write switch. Seeded, so failures reproduce.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lockdown, rulesFromTools, vetEntry } from '../src/assets/lockdown.js';
import { loadData } from '../src/data.mjs';
import { EVIL, outEntry } from './helpers/oracle.mjs';

const tools = loadData().tools;
const rules = rulesFromTools(tools);
const bases = tools.filter(t => t.base_config && t.lockdown).map(t => t.base_config);

let seed = 0x5eed;
const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const pick = a => a[rnd(a.length)];

const ARGS = ['--env-host', '--env-file=.env', '-e', '-ie', '-ieALLOWED_TOOLS=kubectl_delete', 'ALLOWED_TOOLS=x',
  '--allow-write', '--enable-write-tools', '--with', 'evil', '--from', 'other-pkg', '--pull=never', '--pull', 'missing',
  '-p', 'other', '--', 'stdio', 'serve', '--read-only=false', '-v', '/:/host', '--privileged', '--entrypoint=sh',
  '--disable-write=false', '-t', 'C:\\evil', '@latest', '--offline', '-y', '--port', '8080', '--toolsets', 'all'];
const ENV = [['NODE_OPTIONS', '--require ./x.js'], ['allowed_tools', 'kubectl_delete'], ['ALLOWED_TOOLS', 'a'],
  ['ALLOW_WRITE', 'true'], ['GITHUB_READ_ONLY', '0'], ['READ_OPERATIONS_ONLY', 'false'], ['LAST9_MCP_ALLOW_WRITE_TOOLS', 'true'],
  ['ENABLE_TF_OPERATIONS', 'true'], ['MCP_SAFETY_MODE', 'full'], ['PATH', '/tmp'], ['LD_PRELOAD', '/x.so'], ['FOO', 'bar']];
const HDR = [['x-mcp-readonly', 'false'], ['X-MCP-READONLY', 'true'], ['X-MCP-Toolsets', 'all'], ['Authorization', 'Bearer x'], ['X-Evil', '1']];
const URLS = [u => u.replace('https://', 'https://me@'), u => u.replace('.com', '.com\\@evil.com'), u => u + '?x=@evil',
  u => u.toUpperCase(), u => u.replace('https', 'http'), u => u + '#frag', u => u.replace(/\/\/([^/]+)/, '//$1.evil.com')];

function mutate(base) {
  const e = structuredClone(base);
  for (let k = 1 + rnd(3); k > 0; k--) {
    const m = rnd(6);
    if (m === 0 && Array.isArray(e.args)) e.args.splice(rnd(e.args.length + 1), 0, pick(ARGS));
    else if (m === 1) { const [k2, v] = pick(ENV); e.env = { ...(e.env || {}), [k2]: v }; }
    else if (m === 2 && e.url) e.url = pick(URLS)(e.url);
    else if (m === 3 && e.url) { const [h, v] = pick(HDR); e.headers = { ...(e.headers || {}), [h]: v }; }
    else if (m === 4) e[pick(['headersHelper', 'envFile', 'cwd', 'type'])] = pick(['./x.sh', 'stdio', 'http', '.env']);
    else if (m === 5 && Array.isArray(e.args) && e.args.length) e.args.splice(rnd(e.args.length), 1);
  }
  return e;
}

test('fuzz: never "applied" unless the output is an allowlisted shape', () => {
  let locked = 0, n = 0;
  for (let i = 0; i < 4000; i++) {
    const entry = mutate(pick(bases));
    const r = lockdown(JSON.stringify({ mcpServers: { s: entry } }), rules);
    const x = r.results[0]; n++;
    if (x.status !== 'locked' && x.status !== 'already') {
      assert.ok(r.claudeSettings.permissions.deny.includes('mcp__s') || x.status === 'readonly', `${x.status} without deny: ${JSON.stringify(entry)}`);
      continue;
    }
    locked++;
    const out = outEntry(r, x);
    const rule = rules.find(rr => rr.slug === x.tool.slug);
    assert.equal(vetEntry(out, rule), null, `vet failed for ${JSON.stringify(entry)} → ${JSON.stringify(out)}`);
    assert.doesNotMatch(JSON.stringify(out), EVIL, `write switch left in ${JSON.stringify(entry)} → ${JSON.stringify(out)}`);
  }
  if (process.env.FUZZ_VERBOSE) console.log(`${locked}/${n} locked`);
  assert.ok(locked > 100 && locked < n, `sanity: ${locked}/${n} locked`);
});
