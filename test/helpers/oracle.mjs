// Shared oracle for the allowlist tests.
// Tokens that must never survive in an entry we call locked.
export const EVIL = /--env-host|--env-file|headersHelper|allowed_tools|--allow-write|--enable-write|NODE_OPTIONS|"--with|--pull=never|--pull=missing|\\\\\\\\|ALLOW_WRITE|LAST9_MCP_ALLOW_WRITE|ENABLE_TF_OPERATIONS|readonly["\s:]*false/i;

// The output entry for a result, wherever its map lives.
export function outEntry(r, x) {
  const maps = [r.output.mcpServers, r.output.servers, ...Object.values(r.output.projects || {}).map(p => p?.mcpServers)];
  for (const m of maps) if (m && Object.hasOwn(m, x.name)) return m[x.name];
  return null;
}


// An allow-list or write switch we set to empty is the safe setting, not a leftover:
// drop empty env values (and the docker -e that passes them) and empty --flag= args before matching EVIL.
export function forOracle(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const env = { ...(entry.env || {}) };
  const empty = new Set(Object.keys(env).filter(k => env[k] === ''));
  for (const k of empty) delete env[k];
  const args = [];
  const a = Array.isArray(entry.args) ? entry.args : [];
  for (let i = 0; i < a.length; i++) {
    const s = String(a[i]);
    if ((s === '-e' || s === '--env') && (empty.has(a[i + 1]) || /^[A-Za-z_][\w]*=$/.test(String(a[i + 1] ?? '')))) { i++; continue; }
    if (/^(-e|--env=)[A-Za-z_]\w*=$/.test(s)) continue;
    if (/^--[a-z][\w-]*=$/i.test(s)) continue;
    args.push(a[i]);
  }
  return { ...entry, env, args };
}
