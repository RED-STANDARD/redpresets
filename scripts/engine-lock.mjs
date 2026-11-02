// Records the hash of src/assets/lockdown.js next to ENGINE_VERSION, so a test can tell when the
// engine changed without a version bump (the page's stale-cache guard depends on that bump).
// Usage: bump ENGINE_VERSION in src/assets/lockdown.js, then `npm run engine:lock`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from '../src/data.mjs';
import { ENGINE_VERSION } from '../src/assets/lockdown.js';

export const LOCK = path.join(ROOT, 'test/engine-version.lock.json');
export const engineHash = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'src/assets/lockdown.js'), 'utf8').replace(/\r\n/g, '\n')).digest('hex');

if (import.meta.url === `file://${process.argv[1]}`) {
  const old = fs.existsSync(LOCK) ? JSON.parse(fs.readFileSync(LOCK, 'utf8')) : null;
  const sha256 = engineHash();
  if (old && old.sha256 !== sha256 && ENGINE_VERSION <= old.engine_version) {
    console.error(`lockdown.js changed but ENGINE_VERSION is still ${ENGINE_VERSION}. Bump it first, then rerun.`);
    process.exit(1);
  }
  fs.writeFileSync(LOCK, JSON.stringify({ engine_version: ENGINE_VERSION, sha256 }, null, 2) + '\n');
  console.log(`engine-lock: version ${ENGINE_VERSION}, ${sha256.slice(0, 12)}`);
}
