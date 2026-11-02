// Shared oracle for the allowlist tests.
// Tokens that must never survive in an entry we call locked.
export const EVIL = /--env-host|--env-file|headersHelper|allowed_tools|--allow-write|--enable-write|NODE_OPTIONS|"--with|--pull=never|--pull=missing|\\\\\\\\|ALLOW_WRITE|LAST9_MCP_ALLOW_WRITE|ENABLE_TF_OPERATIONS|readonly["\s:]*false/i;

// The output entry for a result, wherever its map lives.
export function outEntry(r, x) {
  const maps = [r.output.mcpServers, r.output.servers, ...Object.values(r.output.projects || {}).map(p => p?.mcpServers)];
  for (const m of maps) if (m && Object.hasOwn(m, x.name)) return m[x.name];
  return null;
}

