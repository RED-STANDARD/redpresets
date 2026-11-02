// The page refuses to run when rules.json and the cached engine disagree on ENGINE_VERSION.
// That only protects users if every engine change bumps the version.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENGINE_VERSION } from '../src/assets/lockdown.js';
import { LOCK, engineHash } from '../scripts/engine-lock.mjs';

test('lockdown.js changes come with an ENGINE_VERSION bump', () => {
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
  if (engineHash() === lock.sha256) return assert.equal(ENGINE_VERSION, lock.engine_version, 'version changed: run `npm run engine:lock`');
  assert.ok(ENGINE_VERSION > lock.engine_version, `src/assets/lockdown.js changed: bump ENGINE_VERSION (now ${ENGINE_VERSION}), then run \`npm run engine:lock\``);
  assert.fail('ENGINE_VERSION bumped: run `npm run engine:lock` to record the new hash');
});
