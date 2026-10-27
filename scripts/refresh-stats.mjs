// Refresh GitHub stats for every tool with a GitHub repo and flag changes.
// Read-only: only GET requests to the GitHub API. Not run in CI on purpose.
//
//   node scripts/refresh-stats.mjs            dry run: print changes, write .stats/report-<date>.json
//   node scripts/refresh-stats.mjs --write    also update data/tools/*.json and append to data/stats-changes.jsonl
//
// Auth: uses `gh api` if the GitHub CLI is logged in, else GITHUB_TOKEN, else unauthenticated (60 req/h).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from '../src/data.mjs';

const WRITE = process.argv.includes('--write');
const STALE_DAYS = 180;
const STAR_PCT = 0.10, STAR_ABS = 100;
const today = new Date().toISOString().slice(0, 10);

let useGh = false;
try { execFileSync('gh', ['auth', 'status'], { stdio: 'ignore' }); useGh = true; } catch {}

async function api(p) {
  if (useGh) {
    try { return JSON.parse(execFileSync('gh', ['api', '-X', 'GET', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); }
    catch { return null; }
  }
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'redpresets-refresh-stats' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const r = await fetch(`https://api.github.com/${p}`, { headers });
  return r.ok ? r.json() : null;
}

const dir = path.join(ROOT, 'data/tools');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
const report = { date: today, write: WRITE, tools: [] };
let flagged = 0;

for (const f of files) {
  const file = path.join(dir, f);
  const t = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!t.source?.repo || t.source.type !== 'github') continue;
  const repo = await api(`repos/${t.source.repo}`);
  if (!repo) { report.tools.push({ slug: t.slug, flags: [`repo ${t.source.repo} not found (deleted, private or renamed?)`] }); flagged++; continue; }
  const rel = await api(`repos/${t.source.repo}/releases/latest`);
  const now = {
    stars: repo.stargazers_count,
    latest_release: rel?.tag_name ?? null,
    release_date: rel?.published_at?.slice(0, 10) ?? null,
    last_push: repo.pushed_at?.slice(0, 10) ?? null,
    archived: !!repo.archived,
    fetched: today
  };
  const old = t.stats || {};
  const flags = [];
  if (repo.full_name.toLowerCase() !== t.source.repo.toLowerCase()) flags.push(`renamed/moved: ${t.source.repo} → ${repo.full_name}`);
  if (now.archived && !old.archived) flags.push('ARCHIVED since last check — review status and preset');
  const lic = repo.license?.spdx_id ?? null;
  if (lic && t.source.license && lic !== t.source.license && lic !== 'NOASSERTION') flags.push(`license changed: ${t.source.license} → ${lic}`);
  if (now.latest_release && now.latest_release !== old.latest_release) flags.push(`new release: ${old.latest_release ?? '—'} → ${now.latest_release} (re-check read-only flags)`);
  if (old.stars != null) {
    const d = now.stars - old.stars;
    if (Math.abs(d) >= STAR_ABS || Math.abs(d) >= old.stars * STAR_PCT) flags.push(`stars ${old.stars} → ${now.stars} (${d > 0 ? '+' : ''}${d})`);
  }
  const age = now.last_push ? (Date.parse(today) - Date.parse(now.last_push)) / 864e5 : Infinity;
  if (age > STALE_DAYS && t.status === 'active') flags.push(`stale: no push in ${Math.round(age)} days — consider status "stale"`);
  if (flags.length) flagged++;
  report.tools.push({ slug: t.slug, repo: repo.full_name, old, now, flags });
  if (WRITE) {
    t.stats = now;
    fs.writeFileSync(file, JSON.stringify(t, null, 2) + '\n');
  }
  console.log(`${flags.length ? '⚑' : '·'} ${t.slug.padEnd(30)} ★${String(now.stars).padStart(6)} ${String(now.latest_release ?? '-').padEnd(14)} ${flags.join('; ')}`);
}

fs.mkdirSync(path.join(ROOT, '.stats'), { recursive: true });
const out = path.join(ROOT, '.stats', `report-${today}.json`);
fs.writeFileSync(out, JSON.stringify(report, null, 2));
if (WRITE) {
  const log = report.tools.filter(x => x.flags.length).map(x => JSON.stringify({ date: today, slug: x.slug, flags: x.flags })).join('\n');
  if (log) fs.appendFileSync(path.join(ROOT, 'data/stats-changes.jsonl'), log + '\n');
  const sitePath = path.join(ROOT, 'data/site.json');
  const site = JSON.parse(fs.readFileSync(sitePath, 'utf8'));
  site.stats_fetched = today;
  fs.writeFileSync(sitePath, JSON.stringify(site, null, 2) + '\n');
}
console.log(`\n${flagged} tool(s) flagged. Report: ${path.relative(ROOT, out)}${WRITE ? ' (data files updated)' : ' (dry run; pass --write to update data)'}`);
