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
