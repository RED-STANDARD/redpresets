// review 5 item 8: every switch rule records the first release whose switch works,
// and the engine floor is at or above it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.mjs';
import { switchProblems, cmpVer } from '../scripts/switch-check.mjs';

const tools = loadData().tools;
const clone = t => JSON.parse(JSON.stringify(t));
const get = s => clone(tools.find(t => t.slug === s));

test('switch-check: every rule with actions passes', () => {
  for (const t of tools) assert.deepEqual(switchProblems(t), [], t.slug);
  assert.ok(tools.filter(t => t.lockdown?.actions?.length).every(t => t.lockdown.min_version_with_switch), 'all backfilled');
});

test('switch-check: a floor below the switch version fails', () => {
  const k = get('mcp-server-kubernetes'); k.lockdown.min_version.version = '2.0.0';
  assert.match(switchProblems(k).join(), /below min_version_with_switch 2\.5\.0/);
  const n = get('kubectl-mcp-server'); n.lockdown.min_version.versions.npm = '1.16.0';
  assert.match(switchProblems(n).join(), /1\.16\.0 \(npm\)/);
  const m = get('argocd-mcp'); delete m.lockdown.min_version_with_switch;
  assert.match(switchProblems(m).join(), /missing/);
  const s = get('argocd-mcp'); delete s.lockdown.min_version;
  assert.match(switchProblems(s).join(), /add min_version >= 0\.3\.0/);
  const e = get('mcp-grafana'); e.lockdown.min_version_with_switch.older = 'ignored';
  assert.match(switchProblems(e).join(), /only leaves oci without a floor/);
  delete e.lockdown.min_version;
  assert.match(switchProblems(e).join(), /add min_version/);
  const u = get('argocd-mcp'); u.lockdown.min_version_with_switch.source = 'http://x';
  assert.match(switchProblems(u).join(), /https/);
  assert.ok(cmpVer('0.0.44', '0.0.9') > 0 && cmpVer('4.1.10', '4.1.9') > 0 && cmpVer('v1.2.0', '1.2') === 0);
});
