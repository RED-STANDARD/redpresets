import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realDate, launchMode, siteChecks } from '../scripts/launch-checks.mjs';

const base = { terms_updated: '2026-11-02', data_checked: '2026-11-02', owner: { organization: 'RED Standard' }, launch: { email_live: false, governing_law: '' } };
const T = '2026-11-03';

test('realDate rejects impossible calendar dates', () => {
  for (const s of ['2026-11-02', '2028-02-29', '2026-12-31']) assert.ok(realDate(s), s);
  for (const s of ['2026-11-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '', undefined]) assert.ok(!realDate(s), String(s));
});

test('terms_updated must be a real date, not just date-shaped', () => {
  const { errors } = siteChecks({ ...base, terms_updated: '2026-11-31' }, '2026-12-15');
  assert.match(errors.join('\n'), /terms_updated 2026-11-31 must be a real/);
});

test('governing law needs a set date, and terms_updated must not be older than it', () => {
  const law = 'the State of Delaware, USA';
  assert.match(siteChecks({ ...base, launch: { ...base.launch, governing_law: law } }, T).errors.join(), /governing_law_set/);
  assert.match(siteChecks({ ...base, launch: { ...base.launch, governing_law: law, governing_law_set: '2026-11-03' } }, T).errors.join(), /bump terms_updated/);
  assert.deepEqual(siteChecks({ ...base, terms_updated: '2026-11-03', launch: { ...base.launch, governing_law: law, governing_law_set: '2026-11-03' } }, T).errors, []);
});

test('launch todo lists email and governing law until set', () => {
  assert.equal(siteChecks(base, T).todo.length, 2);
  assert.equal(siteChecks({ ...base, terms_updated: T, launch: { email_live: true, governing_law: 'x', governing_law_set: T } }, T).todo.length, 0);
});

test('LAUNCH: 1/true/yes/on enable, 0/false/no/off/empty disable, anything else is an error', () => {
  for (const v of ['1', 'true', 'YES', ' on ']) assert.equal(launchMode(v), 'on', v);
  for (const v of ['0', 'false', 'No', 'off', '', undefined]) assert.equal(launchMode(v), 'off', String(v));
  for (const v of ['ture', '2', 'enabled']) assert.equal(launchMode(v), 'bad', v);
});

test('validate exits non-zero on a LAUNCH typo', () => {
  const r = spawnSync(process.execPath, ['scripts/validate.mjs'], { env: { ...process.env, LAUNCH: 'ture' }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /LAUNCH=ture is not understood/);
});
