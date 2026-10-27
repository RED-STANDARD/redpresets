import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export function loadData() {
  const dir = path.join(ROOT, 'data/tools');
  const tools = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()
    .map(f => read(`data/tools/${f}`));
  return {
    site: read('data/site.json'),
    categories: read('data/categories.json'),
    incidents: read('data/incidents.json'),
    tools
  };
}
