// Red Presets lockdown engine. Pure functions, no dependencies.
// Runs in the browser (lockdown page), in Node (build presets) and in tests.
// Nothing here makes network requests.

export const MAX_INPUT = 1_500_000; // characters; larger pastes are rejected with a clear message
export const MAX_DEPTH = 64;        // JSON nesting; real configs use about 5
export const MAX_ARGS = 500;        // per server
export const MAX_SERVERS = 10_000;  // per file
const NESTED = `That config is nested too deeply (more than ${MAX_DEPTH} levels). Paste just the MCP servers.`;

/** Deepest [ / { nesting outside strings. Linear, no recursion. */
function jsonDepth(text) {
  let d = 0, max = 0, str = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (str) { if (c === 92) i++; else if (c === 34) str = false; }
    else if (c === 34) str = true;
    else if (c === 91 || c === 123) { if (++d > max) max = d; }
    else if (c === 93 || c === 125) d--;
  }
  return max;
}

/** Strip line/block comments and trailing commas (outside strings) so JSONC configs parse. */
export function stripJsonc(text) {
  let out = '', i = 0;
  const len = text.length;
  while (i < len) {
    const c = text[i], n = text[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < len && text[j] !== '"') { if (text[j] === '\\') j++; j++; }
      out += text.slice(i, j + 1); i = j + 1; continue;
    }
    if (c === '/' && n === '/') { while (i < len && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('A /* comment is never closed.');
      out += text.slice(i, end + 2).replace(/[^\n]/g, ' '); i = end + 2; continue;
    }
    if (c === ',') {
      // Trailing comma: next significant char (skipping whitespace and comments) is } or ]
      let j = i + 1;
      for (;;) {
        while (j < len && /\s/.test(text[j])) j++;
        if (text[j] === '/' && text[j + 1] === '/') { while (j < len && text[j] !== '\n') j++; continue; }
        if (text[j] === '/' && text[j + 1] === '*') { const e = text.indexOf('*/', j + 2); j = e < 0 ? len : e + 2; continue; }
        break;
      }
      if (text[j] === '}' || text[j] === ']') { i++; continue; }
    }
    out += c; i++;
  }
  return out;
}

/** Find duplicate object keys (JSON.parse silently keeps the last one).
 *  Returns [{path, key}] where path is the list of parent keys. Expects comment-free JSON. */
export function findDuplicateKeys(json) {
  const dups = [];
  const stack = []; // {type:'{'|'[', keys:Set, key:string|null, expectKey:boolean}
  let i = 0;
  const len = json.length;
  const path = () => stack.slice(0, -1).map(f => f.key ?? '[]');
  while (i < len) {
    const c = json[i];
    if (c === '"') {
      let j = i + 1;
      while (j < len && json[j] !== '"') { if (json[j] === '\\') j++; j++; }
      const top = stack[stack.length - 1];
      if (top && top.type === '{' && top.expectKey) {
        let k; try { k = JSON.parse(json.slice(i, j + 1)); } catch { k = json.slice(i + 1, j); }
        if (top.keys.has(k)) dups.push({ path: path(), key: k });
        top.keys.add(k); top.key = k; top.expectKey = false;
      }
      i = j + 1; continue;
    }
    if (c === '{') stack.push({ type: '{', keys: new Set(), key: null, expectKey: true });
    else if (c === '[') stack.push({ type: '[', key: null });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') { const top = stack[stack.length - 1]; if (top && top.type === '{') top.expectKey = true; }
    i++;
  }
  return dups;
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const SERVER_KEYS = ['command', 'url', 'serverUrl', 'httpUrl'];
const URL_KEYS = ['url', 'serverUrl', 'httpUrl'];
const looksLikeServer = v => isObj(v) && SERVER_KEYS.some(k => k in v);

/** Parse an MCP config. Supports {mcpServers:{}} (Claude Code, Cursor, Claude Desktop),
 *  {servers:{}} (VS Code), ~/.claude.json (top-level mcpServers plus projects[path].mcpServers)
 *  and a bare map of servers. Every server map found is returned in `maps`; `key`,
 *  `servers` and `duplicates` describe the first one (kept for older callers). */
export function parseConfig(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Paste an mcp.json first.');
  if (text.length > MAX_INPUT) throw new Error(`That config is ${text.length.toLocaleString('en-US')} characters. The limit is ${MAX_INPUT.toLocaleString('en-US')} (about ${MAX_INPUT / 1e6} MB). Paste just the MCP servers.`);
  const src = text.replace(/^\uFEFF/, '');
  let root, stripped;
  try { stripped = stripJsonc(src); if (jsonDepth(stripped) > MAX_DEPTH) throw new RangeError(NESTED); root = JSON.parse(stripped); }
  catch (e) {
    if (e instanceof RangeError) throw new Error(NESTED);
    if (/^\s*\[\s*mcp_servers\b/m.test(src) || /^\s*[A-Za-z0-9_]+\s*=\s*\S/m.test(src) && !/^\s*[{[]/.test(src)) {
      throw new Error('That looks like TOML (Codex config.toml). Paste a JSON mcp.json instead; we write the Codex TOML for you.');
    }
    throw new Error('That is not valid JSON: ' + jsonErrorWhere(e.message, stripped ?? src));
  }
  if (!isObj(root)) throw new Error('Expected a JSON object like {"mcpServers": {…}}.');
  const maps = [];
  for (const key of ['mcpServers', 'servers']) {
    if (!(key in root)) continue;
    if (!isObj(root[key])) throw new Error(`"${key}" must be an object that maps server names to configs.`);
    maps.push({ path: [key], label: key, format: key, servers: root[key] });
  }
  if (isObj(root.projects)) {
    for (const [p, proj] of Object.entries(root.projects)) {
      if (!isObj(proj) || !('mcpServers' in proj)) continue;
      if (!isObj(proj.mcpServers)) throw new Error(`projects["${p}"].mcpServers must be an object that maps server names to configs.`);
      maps.push({ path: ['projects', p, 'mcpServers'], label: `projects["${p}"].mcpServers`, format: 'mcpServers', servers: proj.mcpServers });
    }
  }
  if (!maps.length) {
    const vals = Object.values(root);
    if (!vals.length || !vals.every(looksLikeServer)) throw new Error('No "mcpServers" or "servers" object found.');
    maps.push({ path: [], label: '', format: null, servers: root });
  }
  const live = maps.filter(m => Object.keys(m.servers).length);
  const total = live.reduce((n, m) => n + Object.keys(m.servers).length, 0);
  if (total > MAX_SERVERS) throw new Error(`That config has ${total.toLocaleString('en-US')} servers. The limit is ${MAX_SERVERS.toLocaleString('en-US')}. Paste fewer at a time.`);
  if (!live.length) throw new Error(`"${maps[0].label || 'mcpServers'}" is empty, so there are no servers to lock down.`);
  const dupAll = findDuplicateKeys(stripped);
  for (const m of live) {
    m.duplicates = [...new Set(dupAll.filter(d => d.path.length === m.path.length && d.path.every((p, i) => p === m.path[i])).map(d => d.key))];
  }
  const first = live[0];
  return { root, maps: live, key: first.path.length === 1 ? first.path[0] : first.path.length ? 'mcpServers' : null, servers: first.servers, duplicates: first.duplicates };
}

/** Add "(line 7, column 3)" to a JSON.parse error. V8 does not always say where. */
function jsonErrorWhere(msg, text) {
  if (/line \d+/.test(msg)) return msg;
  const pos = jsonErrorPos(String(text));
  if (pos < 0) return msg;
  const before = String(text).slice(0, pos);
  const line = before.split('\n').length, col = pos - before.lastIndexOf('\n');
  return `${msg.replace(/ in JSON at position \d+.*$/, '')} (line ${line}, column ${col})`;
}
/** Index of the first syntax error in `t`, or -1. A small iterative JSON scanner. */
function jsonErrorPos(t) {
  let i = 0;
  const ws = () => { while (i < t.length && ' \t\n\r'.includes(t[i])) i++; };
  const str = () => {
    if (t[i] !== '"') return false;
    for (i++; i < t.length; i++) {
      const c = t[i];
      if (c === '"') { i++; return true; }
      if (c === '\\') { i++; if (!'"\\/bfnrtu'.includes(t[i])) return false; if (t[i] === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 1, i + 5))) return false; i += 4; } }
      else if (c < ' ') return false;
    }
    return false;
  };
  const stack = [];
  const value = () => {
    ws();
    const c = t[i];
    if (c === '"') return str();
    if (c === '{' || c === '[') { stack.push({ c, n: 0 }); i++; return true; }
    const m = t.slice(i).match(/^(-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?|true|false|null)/);
    if (!m) return false;
    i += m[0].length; return true;
  };
  if (!value()) return i;
  for (;;) {
    ws();
    const top = stack[stack.length - 1];
    if (!top) return i < t.length ? i : -1;
    const close = top.c === '{' ? '}' : ']';
    if (t[i] === close) { stack.pop(); i++; continue; }
    if (top.n > 0) { if (t[i] !== ',') return i; i++; ws(); }
    top.n++;
    if (top.c === '{') { if (!str()) return i; ws(); if (t[i] !== ':') return i; i++; }
    if (!value()) return i;
  }
}

const HTTP_TYPES = new Set(['http', 'streamable-http', 'streamablehttp', 'sse', 'ws']);

/** Bump when the engine or the rules.json shape changes. The UI refuses to run
 *  if rules.json was built for a different engine (stale cache after a deploy). */
export const ENGINE_VERSION = 16;

// Windows runs npx.cmd / uvx.exe; treat them as the runner itself.
const WIN_SHIMS = /^(npx|npm|pnpm|pnpx|bunx|bun|uvx|uv|pipx|yarn|docker|podman|nerdctl)\.(cmd|exe|bat|ps1)$/;
function basename(p) {
  const b = String(p).split(/[\\/]/).pop().toLowerCase();
  return WIN_SHIMS.test(b) ? b.replace(/\.[a-z0-9]+$/, '') : b.replace(/\.exe$/, '');
}
const argsOf = entry => Array.isArray(entry.args) ? entry.args.map(String) : [];

// ---------- how the server is started ----------
// Rule of thumb: we only say a flag is applied when the command we edit is the server
// itself (or a package runner / container that execs it directly). Anything that runs
// a shell, a script, inline code or another launcher is "unknown": flags we add might
// land on the wrapper, and the wrapper can set its own variables.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish', 'busybox', 'csh', 'tcsh', 'nu', 'xonsh', 'elvish', 'cmd', 'powershell', 'pwsh']);
const INTERPRETER = /^(python(\d+(\.\d+)?)?|pypy\d*|py|node|nodejs|deno|bun|ruby|perl|php|lua(jit)?|rscript|osascript|java|tsx|ts-node|groovy|julia|go)$/;
const LAUNCHERS = new Set(('env sudo doas su runuser pkexec gosu su-exec setpriv wsl direnv nix-shell nix devbox devenv mise rtx asdf pixi conda mamba micromamba poetry pipenv hatch pdm rye uv ' +
  'ssh mosh kubectl oc timeout gtimeout nice ionice nohup stdbuf xargs setsid taskset chrt flock chroot firejail bwrap unshare nsenter systemd-run script time watch caffeinate start exec tini dumb-init ' +
  'op dotenv dotenvx aws-vault with-contenv doppler infisical envchain sops chamber summon teller berglas varlock make just task npm-run-all concurrently pipx npm pnpm yarn').split(/\s+/));
const SCRIPT_FILE = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|pyw|js|mjs|cjs|ts|mts|cts|rb|pl|php|lua|jar)$/i;
const INLINE_CODE = /^(-[a-z]*c[a-z]*|\/[ck]|-command|-c|-e|-ec|-encodedcommand|-f|-file|--eval|-p|--print|-r|--run|--command|eval)$/i;
// Package runners: [bool options, valued options, options whose value is the package]
const NPX_OPTS = [
  '-y --yes --no -q --quiet -s --silent --ignore-existing --prefer-offline --prefer-online --offline --no-install --verbose -d --bun --shell-mode',
  '--registry --cache --userconfig --prefix -w --workspace --loglevel --node-options --script-shell --userconfig',
  '-p --package'];
const UVX_OPTS = [
  '-q --quiet -v --verbose -n --no-cache --offline --isolated --refresh --reinstall -U --upgrade --no-config --native-tls --no-python-downloads --managed-python --no-managed-python --no-progress --preview --no-build --no-binary --no-sources --no-env-file --lfs --system-certs --compile-bytecode --no-index',
  '--with --with-editable --with-requirements -w -p --python --index --default-index -i --index-url --extra-index-url -f --find-links --python-preference --cache-dir --directory --project --config-file --color --prerelease --resolution --exclude-newer --index-strategy --keyring-provider --link-mode -c --constraints --overrides --build-constraint -b --refresh-package -P --upgrade-package --reinstall-package --no-build-package --no-binary-package --env-file --allow-insecure-host --torch-backend',
  '--from'];
const PIPX_OPTS = ['--no-cache --path --pypackages -q --quiet -v --verbose --editable -e', '--python --pip-args --index-url -i --backend', '--spec'];
const RUNNERS = {
  npx: [0, NPX_OPTS], bunx: [0, NPX_OPTS], pnpx: [0, NPX_OPTS], uvx: [0, UVX_OPTS],
  'npm exec': [1, NPX_OPTS], 'npm x': [1, NPX_OPTS], 'pnpm dlx': [1, NPX_OPTS], 'yarn dlx': [1, NPX_OPTS], 'bun x': [1, NPX_OPTS],
  'pipx run': [1, PIPX_OPTS], 'uv tool run': [2, UVX_OPTS]
};
const optSets = ([b, v, p]) => [new Set(b.split(/\s+/)), new Set(v.split(/\s+/)), new Set(p.split(/\s+/))];
const RUNNER_SETS = Object.fromEntries(Object.entries(RUNNERS).map(([k, [skip, o]]) => [k, [skip, optSets(o)]]));
// Local proxies that bridge stdio to a hosted server. mcp-remote is the only one whose
// header option we know; the rest are unknown (flags we add would go to the proxy).
const PROXIES = new Set(['mcp-proxy', 'supergateway', '@modelcontextprotocol/inspector', 'mcp-inspector', 'mcp-superassistant-proxy', '@srbhptl39/mcp-superassistant-proxy', 'mcp-proxy-server', 'mcpo']);
const CONTAINER_CLIS = new Set(['docker', 'podman', 'nerdctl', 'finch']);
// Global options before the subcommand (docker, podman, nerdctl, finch).
const CONTAINER_GLOBAL_VALUED = new Set(('--context -c --host -H --config --log-level -l --tlscacert --tlscert --tlskey --connection --url --identity --root --runroot --storage-driver --storage-opt ' +
  '--cgroup-manager --events-backend --runtime --tmpdir --module --ssh --conmon --imagestore --volumepath --hooks-dir --network-cmd-path --network-config-dir --registries-conf ' +
  '--namespace -n --address -a --snapshotter --cni-path --cni-netconfpath --data-root --hosts-dir').split(/\s+/));
const CONTAINER_GLOBAL_BOOL = new Set('-D --debug --tls --tlsverify --remote -r --syslog --insecure-registry --experimental'.split(/\s+/));

/** Parse a package spec: `@scope/name@1.2`, `name==1.2`, `name[extra]>=1`. */
function pkgSpec(tok) {
  const m = String(tok).match(/^((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)(\[[^\]]*\])?(?:(@|===|==|>=|<=|~=|!=|>|<)(.*))?$/i);
  return m ? { name: m[1].toLowerCase(), raw: m[1], op: m[3] || '', spec: m[4] || '' } : null;
}
const normPkg = n => String(n).toLowerCase().replace(/^(@[^/]+\/)?(.*)$/, (_, s, r) => (s || '') + r.replace(/[._]+/g, '-'));

const runnerKey = (cmd, args) => [`${cmd} ${args[0]} ${args[1]}`, `${cmd} ${args[0]}`, cmd].find(k => RUNNERS[k]) || null;

function wrapperOf(cmd, args) {
  if (cmd && runnerKey(cmd, args)) return hopWrapper(args);
  if (SHELLS.has(cmd)) {
    const c = args.find(a => INLINE_CODE.test(a));
    return c ? `${cmd} ${c}` : args.length ? `${cmd} running ${args.find(a => !a.startsWith('-')) || 'a script'}` : cmd;
  }
  if (SCRIPT_FILE.test(cmd)) return `a script (${cmd})`;
  if (INTERPRETER.test(cmd)) {
    if (/^(python|pypy|py)/.test(cmd)) {
      const m = args.indexOf('-m'), first = args.findIndex(a => !a.startsWith('-'));
      if (m >= 0 && (first < 0 || first > m)) return null; // python -m module: not ours to lock, but not a wrapper
    }
    const c = args.find(a => INLINE_CODE.test(a));
    return c ? `${cmd} ${c}` : `${cmd} running ${args.find(a => !a.startsWith('-')) || 'code'}`;
  }
  if ((cmd === 'npx' || cmd === 'npm') && args.some(a => a === '-c' || a === '--call' || a.startsWith('--call='))) return `${cmd} -c`;
  if (LAUNCHERS.has(cmd)) return cmd === 'env' && args.some(a => /^(-S|--split-string)/.test(a)) ? 'env -S' : `${cmd}${args[0] && !args[0].startsWith('-') ? ' ' + args[0] : ''}`;
  return hopWrapper(args);
}
// A shell or interpreter one hop in (docker `img sh -c`, `npx pkg bash -c`)
function hopWrapper(args) {
  for (let i = 0; i < args.length - 1; i++) {
    const b = basename(args[i]);
    if ((SHELLS.has(b) || INTERPRETER.test(b)) && INLINE_CODE.test(args[i + 1])) return `${b} ${args[i + 1]}`;
  }
  return null;
}

function runnerLaunch(cmd, args) {
  const key = runnerKey(cmd, args);
  if (!key) return null;
  const [skip, [bool, valued, pkgOpt]] = RUNNER_SETS[key];
  const pkgs = [];
  let envFile = null;
  for (let i = skip; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return finish(i + 1);
    if (!a.startsWith('-') || a === '-') return finish(i);
    const [name, val] = a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    if (pkgOpt.has(name)) { const v = val ?? args[i + 1]; if (v === undefined) break; pkgs.push({ i: val === undefined ? i + 1 : i, tok: v, fromOpt: true }); if (val === undefined) i++; continue; }
    if (name === '--env-file') envFile = val ?? args[i + 1];
    if (valued.has(name)) { if (val === undefined) i++; continue; }
    if (bool.has(name)) continue;
    return { kind: 'unknown', reason: 'runner', why: `${key} with ${a}, an option we don't know` };
  }
  return { kind: 'unknown', reason: 'runner', why: `${key} without a package to run` };
  function finish(exe) {
    if (exe >= args.length) return { kind: 'unknown', reason: 'runner', why: `${key} without a package to run` };
    const exeSpec = pkgSpec(args[exe]);
    if (!pkgs.length) pkgs.push({ i: exe, tok: args[exe] });
    return { kind: 'runner', runner: key, pkgs: pkgs.map(p => ({ ...p, ...pkgSpec(p.tok) })).filter(p => p.name), exe, exeName: exeSpec ? exeSpec.name.split('/').pop() : basename(args[exe]), start: exe + 1, envFile };
  }
}

function containerLaunch(cmd, args) {
  let i = cmd === 'lima' ? 1 : 0;
  const cli = cmd === 'lima' ? 'lima nerdctl' : cmd;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    const a = args[i], name = a.split('=')[0];
    if (a.includes('=') && (CONTAINER_GLOBAL_VALUED.has(name) || CONTAINER_GLOBAL_BOOL.has(name))) continue;
    if (CONTAINER_GLOBAL_VALUED.has(a)) { i++; continue; }
    if (CONTAINER_GLOBAL_BOOL.has(a)) continue;
    return { kind: 'unknown', reason: 'docker', why: `${cli} ${a}, a global option we don't know` };
  }
  let run = -1;
  if (args[i] === 'run') run = i;
  else if (args[i] === 'container' && args[i + 1] === 'run') run = i + 1;
  if (run < 0) {
    const sub = args.slice(i, i + 2).filter(Boolean).join(' ') || '(nothing)';
    return { kind: 'unknown', reason: 'docker', container: true, why: `${cli} ${sub}: the server's options live in a compose file, a running container or somewhere else we can't see` };
  }
  const image = dockerImageIndex(args, run + 1);
  if (image < 0) return { kind: 'unknown', reason: 'docker', container: true, image: true, why: `we can't tell which argument is the image (an option we don't know may take a value)` };
  const opts = args.slice(run + 1, image);
  if (opts.some(a => /^--entrypoint(=|$)/.test(a))) return { kind: 'wrapped', why: `${cli} run --entrypoint (the entrypoint replaces the server's own start command)` };
  const envFile = opts.find((a, k) => /^--env-file(=|$)/.test(a) || opts[k - 1] === '--env-file');
  return { kind: 'container', cli, run, image, start: image + 1, envFile: envFile ? (envFile.startsWith('--env-file=') ? envFile.slice(11) : envFile === '--env-file' ? '' : envFile) : null };
}

/** How a server entry is started. kind: http | proxy | container | runner | direct | wrapped | unknown | invalid */
export function launchOf(entry) {
  if (!isObj(entry)) return { kind: 'invalid' };
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
  const urlKeys = URL_KEYS.filter(k => k in entry);
  const url = urlKeys.length ? entry[urlKeys[0]] : undefined;
  // Clients disagree on which wins when both are set (Claude Code reads type, others the
  // first key they know), so we can't tell which server actually starts.
  if (urlKeys.length && 'command' in entry) return { kind: 'unknown', reason: 'mixed', why: 'this entry has both "command" and a URL, and clients disagree on which one they use' };
  if (urlKeys.length > 1) return { kind: 'unknown', reason: 'mixed', why: `this entry has more than one URL key (${urlKeys.join(', ')}), and clients disagree on which one they use` };
  if (url !== undefined || HTTP_TYPES.has(type)) {
    if ('command' in entry) return { kind: 'unknown', reason: 'mixed', why: `"type" is ${entry.type} but the entry also has a "command"` };
    return { kind: 'http', url: typeof url === 'string' ? url : '' };
  }
  if (typeof entry.command !== 'string' || !entry.command.trim()) return { kind: 'invalid' };
  const raw = entry.command.trim();
  const args = argsOf(entry);
  // A command string with spaces is how some clients pass a whole command line. The only
  // spaces we accept are inside a Windows drive path (C:\Program Files\…\server.exe).
  if (/\s/.test(raw) && (!/^[A-Za-z]:\\/.test(raw) || /\s[-/]|&&|\||;|\$|\s[A-Za-z]:\\/.test(raw))) return { kind: 'wrapped', why: 'a whole command line in "command"' };
  const cmd = basename(raw);
  if (CONTAINER_CLIS.has(cmd) || (cmd === 'lima' && args[0] === 'nerdctl')) {
    const c = containerLaunch(cmd, args);
    if (c.kind === 'container') {
      // The args after the image replace the image's CMD: a shell or launcher there wraps the server.
      const first = args[c.start] === undefined ? '' : basename(args[c.start]);
      const w = SHELLS.has(first) || INTERPRETER.test(first) || SCRIPT_FILE.test(first) ? first : hopWrapper(args.slice(c.start));
      if (w) return { kind: 'wrapped', container: true, why: `${w} after the image` };
    }
    return { ...c, container: true };
  }
  const w = wrapperOf(cmd, args);
  if (w) return { kind: 'wrapped', why: w };
  const r = runnerLaunch(cmd, args);
  const names = r?.kind === 'runner' ? r.pkgs.map(p => p.name) : r ? [] : [cmd];
  if (names.some(n => PROXIES.has(n)) || PROXIES.has(r?.exeName)) return { kind: 'wrapped', reason: 'proxy', why: `the ${names.find(n => PROXIES.has(n)) || r.exeName} proxy` };
  if (names.includes('mcp-remote') || r?.exeName === 'mcp-remote') {
    const from = r ? r.start : 0;
    const u = args.slice(from).find(a => /^https?:\/\//i.test(a));
    if (!u) return { kind: 'unknown', reason: 'proxy', why: 'mcp-remote without a URL' };
    return { kind: 'proxy', url: u, start: from };
  }
  if (r) return r;
  return { kind: 'direct', exeName: cmd, start: 0 };
}

export function transportOf(entry) {
  const l = launchOf(entry);
  if (l.kind === 'invalid') return isObj(entry) ? 'stdio' : 'invalid';
  if (l.kind === 'http') return 'http';
  if (l.kind === 'proxy') return 'proxy';
  if (l.container) return 'docker';
  return 'stdio';
}

/** Kept for callers of the old API: a description of the wrapper, or null. */
export function shellWrapper(entry) { const l = launchOf(entry); return l.kind === 'wrapped' ? l.why : null; }

/** Parse a server URL with the WHATWG parser (what Node and browsers use to connect).
 *  Returns {hostPath, url} or {why} for anything we won't match on: a backslash, user
 *  info, an unexpanded ${VAR}, a non-default port, a query, or a non-http(s) scheme. */
export function parseServerUrl(raw) {
  const s = String(raw ?? '');
  if (!s.trim()) return { why: 'no URL' };
  if (s !== s.trim() || /[\s\u0000-\u001f\u007f]/.test(s)) return { why: 'the URL has spaces or control characters' };
  if (s.includes('\\')) return { why: 'the URL has a backslash, which URL parsers read as /' };
  if (/\$\{|\$[A-Za-z_]/.test(s)) return { why: 'the URL has a ${…} placeholder, so we can\'t see where it points' };
  let u;
  try { u = new URL(s); } catch { return { why: 'the URL does not parse' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { why: `the URL uses ${u.protocol}` };
  const authority = s.slice(s.indexOf('//') + 2).split(/[/?#]/)[0];
  if (u.username || u.password || authority.includes('@')) return { why: 'the URL has a user name or @ before the host' };
  if (u.port) return { why: 'the URL has a port, so it may not be the vendor\'s server' };
  if (u.search || u.hash) return { why: 'the URL has a query or fragment' };
  return { hostPath: u.hostname + u.pathname, url: u };
}
// Docs placeholders like https://mcp.<region>.example.com still name the vendor's host.
function hostPath(u) { return parseServerUrl(u).hostPath || parseServerUrl(String(u ?? '').replace(/<[a-z0-9_-]+>/gi, 'placeholder')).hostPath || ''; }
/** Normalise an image reference the way Docker does: no registry means docker.io, a
 *  single name means docker.io/library/…. Returns {ref: 'host/path', host, qualified, tag,
 *  digest} or null for anything that is not a plain reference (spaces, uppercase repo). */
export function imageRef(img) {
  const s = String(img ?? '');
  const m = s.match(/^([^@\s]+?)(?::([A-Za-z0-9_][A-Za-z0-9_.-]{0,127}))?(?:@(sha256:[0-9a-f]{64}))?$/);
  if (!m) return null;
  const parts = m[1].split('/');
  let host = 'docker.io', qualified = false;
  if (parts.length > 1 && (/[.:]/.test(parts[0]) || parts[0] === 'localhost')) { host = parts.shift().toLowerCase(); qualified = true; }
  if (host === 'index.docker.io' || host === 'registry-1.docker.io') host = 'docker.io';
  if (!parts.length || parts.some(p => !/^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/.test(p))) return null;
  if (host === 'docker.io' && parts.length === 1) parts.unshift('library');
  return { ref: host + '/' + parts.join('/'), host, qualified, tag: m[2] || '', digest: m[3] || '' };
}

// ---------- registry identity ----------
// Rules list (ecosystem, name) pairs verified against the upstream repo (identity in
// data/tools/*.json). npx & co. install from npm, uvx and pipx from PyPI: a name only
// counts on the registry it was verified on.
const PYPI_RUNNERS = new Set(['uvx', 'uv tool run', 'pipx run']);
const ecoOf = runner => PYPI_RUNNERS.has(runner) ? 'pypi' : 'npm';
// min_version.versions can raise the floor for one ecosystem (npm, pypi, oci): a wrapper
// package can need a newer release than the server it starts.
const floorOf = (mv, eco) => (eco && mv.versions?.[eco]) || mv.version;
const pep503 = n => String(n).toLowerCase().replace(/[-_.]+/g, '-');
/** The identity entry for a package launch, or null. `exe` is the command the runner
 *  executes when it was chosen with --from/-p/--spec (exact, case-sensitive). */
function pkgIdentity(ids, runner, name, exe) {
  const eco = ecoOf(runner);
  const e = (ids[eco] || []).find(x => eco === 'npm' ? x.name === name : pep503(x.name) === pep503(name));
  if (!e) return null;
  const bins = e.bins || [];
  if (exe !== undefined) return bins.includes(exe) ? e : null;
  // Without --from: uvx and pipx run the command named after the package; npx runs the
  // package's only bin, or the one named after it.
  if (eco === 'pypi') return bins.includes(name) ? e : null;
  const short = name.split('/').pop();
  return bins.length === 1 || bins.includes(short) ? e : null;
}
/** Exact image match on the normalised registry/namespace/repo. Podman and nerdctl may
 *  resolve a short name through their own registry list, so they need the full name. */
function imageIdentity(ids, image, cli) {
  const r = imageRef(image);
  if (!r) return false;
  if (cli && cli !== 'docker' && !r.qualified) return false;
  return (ids.oci || []).includes(r.ref);
}
/** A direct command: exactly a documented name (optionally .exe) or documented absolute path. */
function exeIdentity(ids, command) {
  return (ids.exe || []).some(x => command === x || (!x.includes('/') && command === x + '.exe'));
}
const exeBase = x => String(x).split('/').pop().toLowerCase();

const reCache = new Map();
const re = p => { let r = reCache.get(p); if (!r) { r = new RegExp(p, 'i'); reCache.set(p, r); } return r; };

/** Does rule `r` claim this launch? Only whole tokens: a package name, an executable
 *  basename, an image repo, a URL host+path, or a fixed argv prefix. */
function claims(r, l, entry) {
  const ids = r.ids || {};
  if (ids.argv && isObj(entry) && typeof entry.command === 'string') {
    const t = [basename(entry.command), ...argsOf(entry)];
    if (ids.argv.some(seq => seq.every((w, i) => t[i] === w))) return true;
  }
  switch (l.kind) {
    case 'http': case 'proxy': { const hp = hostPath(l.url); return !!hp && (ids.urls || []).some(p => re(p).test(hp)); }
    case 'container': return imageIdentity(ids, argsOf(entry)[l.image]);
    case 'runner': {
      const exe = argsOf(entry)[l.exe];
      return l.pkgs.some(p => pkgIdentity(ids, l.runner, p.raw, p.fromOpt ? exe : undefined));
    }
    // Claimed on the case-insensitive basename so the message can name the server; the
    // strict gate then requires the exact documented command.
    case 'direct': return (ids.exe || []).some(x => exeBase(x) === l.exeName);
    default: return false;
  }
}

/** Find the most specific rule for a server entry. Lower priority number wins. */
export function identify(entry, rules, launch = launchOf(entry)) {
  const hits = rules.filter(r => claims(r, launch, entry));
  hits.sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
  return hits[0] || null;
}

function parseVer(v) {
  const m = String(v).match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?$/);
  return m ? { n: [+m[1], +(m[2] || 0), +(m[3] || 0)], pre: m[4] || '' } : null;
}
function cmpVersion(a, b) {
  const pa = parseVer(a), pb = parseVer(b);
  for (let i = 0; i < 3; i++) { const d = pa.n[i] - pb.n[i]; if (d) return d; }
  if (pa.pre && !pb.pre) return -1; // 3.6.0-beta.1 < 3.6.0
  if (!pa.pre && pb.pre) return 1;
  return 0;
}

// ---------- docker run ----------
// Every `docker run` / `podman run` option that takes a value (docker run --help, v27,
// plus podman/nerdctl extras). Anything not here and not in DOCKER_BOOL is treated as
// unknown: we then cannot be sure where the image is, and refuse to lock.
const DOCKER_VALUED = new Set(('-a --attach --add-host --annotation --blkio-weight --blkio-weight-device --cap-add --cap-drop ' +
  '--cgroup-parent --cgroupns --cidfile --cpu-count --cpu-percent --cpu-period --cpu-quota --cpu-rt-period --cpu-rt-runtime ' +
  '-c --cpu-shares --cpus --cpuset-cpus --cpuset-mems --device --device-cgroup-rule --device-read-bps --device-read-iops ' +
  '--device-write-bps --device-write-iops --dns --dns-option --dns-search --domainname --entrypoint -e --env --env-file ' +
  '--expose --gpus --group-add --health-cmd --health-interval --health-retries --health-start-interval --health-start-period ' +
  '--health-timeout -h --hostname --io-maxbandwidth --io-maxiops --ip --ip6 --ipc --isolation --kernel-memory -l --label ' +
  '--label-file --link --link-local-ip --log-driver --log-opt --mac-address -m --memory --memory-reservation --memory-swap ' +
  '--memory-swappiness --mount --name --network --net --network-alias --net-alias --oom-score-adj --pid --pids-limit ' +
  '--platform -p --publish --pull --restart --runtime --security-opt --shm-size --stop-signal --stop-timeout --storage-opt ' +
  '--sysctl --tmpfs --ulimit -u --user --userns --uts -v --volume --volume-driver --volumes-from -w --workdir ' +
  '--arch --os --variant --secret --userns --hooks-dir --log-level --requires --pod --umask --uidmap --gidmap --subuidname --subgidname --chrootdirs --seccomp-policy --sdnotify --preserve-fds --passwd-entry --group-entry --decryption-key --authfile --cert-dir --creds --detach-keys').split(/\s+/));
const DOCKER_BOOL = new Set(('-d --detach -i --interactive -t --tty --rm --init --privileged --read-only -P --publish-all ' +
  '--no-healthcheck --oom-kill-disable -q --quiet --disable-content-trust --sig-proxy --help --tls-verify --replace --http-proxy ' +
  '--no-hosts --read-only-tmpfs --rootfs --systemd --env-host').split(/\s+/));

/** Index of the image in a docker/podman run args array, or -1 when we cannot be sure.
 *  `from` is the first option after `run` (1 for a plain `run ...` array). */
export function dockerImageIndex(args, from = 1) {
  for (let i = from; i < args.length; i++) {
    const a = String(args[i]);
    if (a === '--') return i + 1 < args.length ? i + 1 : -1;
    if (!a.startsWith('-') || a === '-') return i;
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      if (a.includes('=')) { if (DOCKER_VALUED.has(name) || DOCKER_BOOL.has(name)) continue; return -1; }
      if (DOCKER_VALUED.has(name)) { i++; continue; }
      if (DOCKER_BOOL.has(name)) continue;
      return -1;
    }
    // short options: -it, -eKEY=V, -e KEY, -p8080:80
    if (DOCKER_VALUED.has(a)) { i++; continue; }
    if (DOCKER_BOOL.has(a)) continue;
    const letters = a.slice(1);
    let ok = true;
    for (let k = 0; k < letters.length; k++) {
      const f = '-' + letters[k];
      if (DOCKER_BOOL.has(f)) continue;
      if (DOCKER_VALUED.has(f)) { if (k === letters.length - 1) i++; break; } // value attached or next arg
      ok = false; break;
    }
    if (!ok) return -1;
  }
  return -1;
}

/** Split combined short options between `run` and the image (-ie K, -ieK=V, -it) into
 *  one option per token, so every later step sees -e K=V. Returns the new image index. */
const SHORT_VALUED = new Set(['a', 'c', 'e', 'h', 'l', 'm', 'p', 'u', 'v', 'w']);
const SHORT_BOOL = new Set(['d', 'i', 't', 'q', 'P']);
function splitShortClusters(args, from, img, ctx) {
  for (let i = from; i < img; i++) {
    const a = String(args[i]);
    if (a.startsWith('--')) { if (!a.includes('=') && DOCKER_VALUED.has(a)) i++; continue; }
    if (!a.startsWith('-') || a.length < 2) continue;
    if (a.length === 2 || !SHORT_BOOL.has(a[1])) { if (DOCKER_VALUED.has(a)) i++; continue; } // -e, -it handled below, -eK=V stays
    const letters = a.slice(1), out = [];
    if (![...letters].some(c => SHORT_VALUED.has(c))) continue; // -it: nothing hidden in it
    let k = 0, extra = 0;
    for (; k < letters.length; k++) {
      const c = letters[k];
      if (SHORT_BOOL.has(c)) { out.push('-' + c); continue; }
      if (SHORT_VALUED.has(c)) {
        const rest = letters.slice(k + 1).replace(/^=/, '');
        if (rest) out.push('-' + c, rest); else { out.push('-' + c); extra = 1; }
        break;
      }
      return img; // unknown letter: leave it, the vet will refuse
    }
    if (out.length === 1 && !extra) continue;
    if (out.length === 1 && extra) { i++; continue; }
    args.splice(i, 1, ...out);
    ctx?.changes.push(`Split ${a} into ${out.join(' ')}`);
    img += out.length - 1;
    i += out.length - 1 + extra;
  }
  return img;
}

/** Parse the -e/--env options between `run` and the image: [{i, len, key, value}] */
function dockerEnvOpts(args, img, from = 1) {
  const out = [];
  for (let i = from; i < img; i++) {
    const a = String(args[i]);
    let val = null, len = 1;
    if (a === '-e' || a === '--env') { val = String(args[i + 1] ?? ''); len = 2; }
    else if (a.startsWith('--env=')) val = a.slice(6);
    else if (/^-e[^-]/.test(a)) val = a.slice(2);
    else if (DOCKER_VALUED.has(a) || (a.startsWith('--') && DOCKER_VALUED.has(a.split('=')[0]) && !a.includes('='))) { i++; continue; }
    if (val === null) continue;
    const eq = val.indexOf('=');
    out.push({ i, len, key: eq < 0 ? val : val.slice(0, eq), value: eq < 0 ? undefined : val.slice(eq + 1) });
    i += len - 1;
  }
  return out;
}

const FALSY = /^(false|0|no|off|f|n)$/i;
const BOOLISH = /^(true|false|0|1|yes|no|on|off|t|f|y|n)$/i;
const HEADER_ARG = /^\s*([A-Za-z0-9-]+)\s*:\s*(.*)$/;
/** Split a flag into {name, value}. Go's std `flag` package (flag_style "go") treats
 *  -x and --x alike, so both are reported as --x. */
function flagOf(arg, go) {
  const a = String(arg);
  const m = go ? a.match(/^--?([^-=][^=]*)(?:=(.*))?$/s) : a.match(/^(--[^=]+|-[^-=][^=]*)(?:=(.*))?$/s);
  if (!m) return null;
  return { name: go ? '--' + m[1] : m[1], value: m[2] };
}

/** Where the server's own args start: after the image, after the package runner's
 *  executable, or 0 when the command is the server. Then after a known subcommand. */
function serverRegion(entry, rule, ctx) {
  const args = entry.args;
  let start = ctx.transport === 'docker' ? ctx.image + 1 : ctx.launch.start;
  const subs = (rule.subcommands || []).map(s => s.split(' ')).sort((a, b) => b.length - a.length);
  for (const words of subs) {
    if (words.every((w, j) => args[start + j] === w)) { start += words.length; ctx.sub = true; break; }
  }
  return start;
}

/** Apply one rule action. Returns false when the action does not apply to this transport. */
function applyAction(entry, action, ctx, rule) {
  const t = ctx.transport;
  if (action.when && !(action.when === t || (action.when === 'http' && t === 'proxy'))) return false;
  // Remote and mcp-remote servers only take header switches; local servers never do.
  if ((t === 'proxy' || t === 'http') !== (action.type === 'set_header')) return false;
  const args = entry.args = Array.isArray(entry.args) ? [...entry.args] : [];
  const go = rule.flag_style === 'go';
  const fl = a => flagOf(a, go);
  const is = (a, name) => fl(a)?.name === name;
  const bare = (a, name) => { const f = fl(a); return !!f && f.name === name && f.value === undefined; };
  const valued = new Set((rule.value_flags || []).map(f => fl(f)?.name || f));
  const region = () => serverRegion(entry, rule, ctx);
  const before = ctx.changes.length;
  // remove flag `name` (any form) in the server region, with its value when it takes one
  const removeFlag = (name, withValue, label = 'Removed', keep = new Set()) => {
    const r0 = region();
    for (let i = args.length - 1; i >= r0; i--) {
      if (!is(args[i], name) || keep.has(args[i])) continue;
      const next = args[i + 1];
      const takesValue = bare(args[i], name) && next !== undefined && !String(next).startsWith('-') && (withValue || valued.has(name) || BOOLISH.test(next));
      ctx.changes.push(`${label} ${args[i]}${takesValue ? ' ' + next : ''}`);
      args.splice(i, takesValue ? 2 : 1);
    }
  };
  switch (action.type) {
    case 'append_arg': {
      const want = fl(action.arg);
      const name = want ? want.name : action.arg;
      const hasEq = action.arg.includes('=');
      const prefix = action.replace_prefix;
      if (prefix) {
        const r0 = region();
        for (let i = args.length - 1; i >= r0; i--) {
          if (args[i] === action.arg) continue;
          if (is(args[i], prefix)) {
            const v = bare(args[i], prefix) && args[i + 1] !== undefined && !String(args[i + 1]).startsWith('-');
            ctx.changes.push(`Removed ${args[i]}${v ? ' ' + args[i + 1] : ''}`); args.splice(i, v ? 2 : 1);
          }
        }
      }
      // Existing copies of the flag: --flag=false is false; `--flag false` is ambiguous
      // (a Cobra or Go bool flag treats "false" as a stray positional arg). Normalise all of them:
      // most parsers let the last copy win.
      let kept = -1;
      const r0 = region();
      const atSub = ctx.sub;
      for (let i = r0; i < args.length; i++) {
        const a = String(args[i]);
        const f = fl(a);
        if (!f || f.name !== name) continue;
        if (a === action.arg || (!hasEq && f.value === undefined)) {
          if (!hasEq && args[i + 1] !== undefined && BOOLISH.test(args[i + 1])) {
            ctx.changes.push(`Removed the stray value after ${a} ("${a} ${args[i + 1]}" is not reliably parsed)`);
            ctx.warnings.push(`"${a} ${args[i + 1]}" was ambiguous: many CLIs read the bool flag as on and "${args[i + 1]}" as a separate argument. We rewrote it as ${a}.`);
            args.splice(i + 1, 1);
          }
        } else if (!hasEq && f.value !== undefined && !FALSY.test(f.value)) {
          // --read-only=true: equivalent; keep it
        } else {
          ctx.changes.push(`Replaced ${a} with ${action.arg}`); args[i] = action.arg;
        }
        if (kept < 0) kept = i;
        else { ctx.changes.push(`Removed duplicate ${args[i]}`); args.splice(i, 1); i--; }
      }
      if (kept >= 0) { if (ctx.changes.length === before) ctx.already.push(`${action.arg} already set`); break; }
      // In a container, args after the image replace its default command: only add the
      // flag when the server's subcommand is already there.
      if (action.only_after_subcommand && !atSub) break;
      args.splice(r0, 0, action.arg); ctx.changes.push(`Added ${action.arg}`);
      break;
    }
    case 'set_flag_value': {
      const { flag, value } = action;
      const r0 = region();
      let i = args.findIndex((a, j) => j >= r0 && is(a, flag));
      if (i < 0) { args.splice(r0, 0, flag, value); ctx.changes.push(`Added ${flag} ${value}`); break; }
      const f = fl(args[i]);
      if (f.value === undefined) {
        if (args[i + 1] === value) ctx.already.push(`${flag} ${value} already set`);
        else if (args[i + 1] === undefined || String(args[i + 1]).startsWith('-')) { args.splice(i + 1, 0, value); ctx.changes.push(`Added ${value} after ${args[i]}`); }
        else { ctx.changes.push(`Changed ${args[i]} ${args[i + 1]} → ${value}`); args[i + 1] = value; }
      } else if (f.value === value) ctx.already.push(`${args[i]} already set`);
      else { ctx.changes.push(`Changed ${args[i]} → ${flag}=${value}`); args[i] = `${flag}=${value}`; }
      // Later copies of the flag would win in most CLI parsers: drop them.
      for (let j = args.length - 1; j > i + (fl(args[i]).value === undefined ? 1 : 0); j--) {
        if (is(args[j], flag)) {
          const v = bare(args[j], flag) && args[j + 1] !== undefined;
          ctx.changes.push(`Removed duplicate ${args[j]}${v ? ' ' + args[j + 1] : ''}`); args.splice(j, v ? 2 : 1);
        }
      }
      break;
    }
    case 'keep_flag': {
      // A read-only flag the user already set and that some releases still honour: never
      // added, never weakened. Truthy copies become one bare flag, off copies go.
      const r0 = region();
      let kept = -1;
      for (let i = r0; i < args.length; i++) {
        const f = fl(args[i]);
        if (!f || f.name !== action.flag) continue;
        const stray = f.value === undefined && args[i + 1] !== undefined && BOOLISH.test(args[i + 1]);
        const off = f.value !== undefined ? FALSY.test(f.value) : stray && FALSY.test(args[i + 1]);
        if (stray) { ctx.changes.push(`Removed the stray value after ${args[i]} ("${args[i]} ${args[i + 1]}" is not reliably parsed)`); args.splice(i + 1, 1); }
        if (off || kept >= 0) { ctx.changes.push(`Removed ${off ? '' : 'duplicate '}${args[i]}`); args.splice(i, 1); i--; continue; }
        if (args[i] !== action.flag) { ctx.changes.push(`Replaced ${args[i]} with ${action.flag}`); args[i] = action.flag; }
        kept = i;
      }
      if (kept >= 0) ctx.keepFlag = action;
      return ctx.changes.length > before || kept >= 0 ? (ctx.changes.length === before && ctx.already.push(`${action.flag} kept`), true) : false;
    }
    case 'remove_args': {
      // keep: exact args the rule itself writes (an empty --flag= that another action adds).
      for (const name of action.args) removeFlag(name, action.with_value, 'Removed', new Set(action.keep || []));
      break;
    }
    case 'set_env': {
      entry.env = { ...(isObj(entry.env) ? entry.env : {}) };
      for (const [k, v] of Object.entries(action.env)) {
        // Windows treats env names case-insensitively: drop other spellings of ours.
        for (const other of Object.keys(entry.env)) if (other !== k && other.toUpperCase() === k.toUpperCase()) { ctx.changes.push(`Removed env ${other} (another spelling of ${k})`); delete entry.env[other]; }
        if (entry.env[k] === v) ctx.already.push(`${k}=${v} already set`);
        else { ctx.changes.push(entry.env[k] !== undefined ? `Changed ${k}=${entry.env[k]} → ${v}` : `Set ${k}=${v}`); entry.env[k] = v; }
        if (t === 'docker') {
          for (const o of dockerEnvOpts(args, ctx.image, ctx.launch.run + 1).filter(o => o.key !== k && o.key.toUpperCase() === k.toUpperCase()).reverse()) {
            ctx.changes.push(`Removed ${o.len === 2 ? args[o.i] + ' ' + args[o.i + 1] : args[o.i]} (another spelling of ${k})`);
            args.splice(o.i, o.len); ctx.image -= o.len;
          }
          const img = ctx.image;
          const opts = dockerEnvOpts(args, img, ctx.launch.run + 1).filter(o => o.key === k);
          // Inline values (-e K=x, --env=K=x, -eK=x) override the passthrough: fix them in place.
          // Docker uses the last occurrence, so normalise every copy.
          let passed = false;
          for (const o of opts) {
            if (o.value === undefined) { passed = true; continue; }
            if (o.value !== v) {
              const form = o.len === 2 ? [args[o.i], `${k}=${v}`] : [String(args[o.i]).startsWith('--env=') ? `--env=${k}=${v}` : `-e${k}=${v}`];
              ctx.changes.push(`Changed ${o.len === 2 ? args[o.i] + ' ' + args[o.i + 1] : args[o.i]} → ${form.join(' ')}`);
              args.splice(o.i, o.len, ...form);
            }
            passed = true;
          }
          if (!passed) {
            args.splice(img, 0, '-e', k); ctx.image += 2;
            ctx.changes.push(`Passed ${k} into the container (-e ${k})`);
          }
        }
      }
      break;
    }
    case 'remove_env': {
      for (const k of action.keys) {
        const K = k.toUpperCase();
        if (isObj(entry.env)) for (const ek of Object.keys(entry.env)) if (ek.toUpperCase() === K) { ctx.changes.push(`Removed env ${ek}`); const e = { ...entry.env }; delete e[ek]; entry.env = e; }
        if (t === 'docker') {
          for (const o of dockerEnvOpts(args, ctx.image, ctx.launch.run + 1).filter(o => o.key.toUpperCase() === K).reverse()) {
            ctx.changes.push(`Removed ${o.len === 2 ? args[o.i] + ' ' + args[o.i + 1] : args[o.i]}`);
            args.splice(o.i, o.len); ctx.image -= o.len;
          }
        }
      }
      break;
    }
    case 'set_header': {
      if (t === 'proxy') {
        // mcp-remote reads `--header "Name:value"` (two args). Normalise every copy of ours.
        const want = `${action.header}:${action.value}`;
        const hit = [];
        for (let j = ctx.launch.start; j < args.length; j++) {
          const two = args[j] === '--header' && j + 1 < args.length ? args[j + 1] : null;
          const eq = String(args[j]).startsWith('--header=') ? args[j].slice(9) : null;
          const h = HEADER_ARG.exec(two ?? eq ?? '');
          if (h && h[1].toLowerCase() === action.header.toLowerCase()) hit.push({ j, len: two !== null ? 2 : 1, ok: two !== null && h[2].trim() === action.value });
          if (two !== null) j++;
        }
        if (hit.length === 1 && hit[0].ok) { ctx.already.push(`${action.header} already set`); break; }
        for (const h of hit.reverse()) { ctx.changes.push(`Removed ${args.slice(h.j, h.j + h.len).join(' ')}`); args.splice(h.j, h.len); }
        args.push('--header', want); ctx.changes.push(`Added --header ${want} (passed by mcp-remote)`);
        break;
      }
      entry.headers = { ...(isObj(entry.headers) ? entry.headers : {}) };
      // Header names are case-insensitive: keep exactly one copy, in the documented spelling.
      const copies = Object.keys(entry.headers).filter(h => h.toLowerCase() === action.header.toLowerCase());
      if (copies.length === 1 && copies[0] === action.header && String(entry.headers[copies[0]]).trim().toLowerCase() === String(action.value).toLowerCase()) { ctx.already.push(`${action.header} already set`); break; }
      for (const h of copies) { ctx.changes.push(`Removed header ${h}: ${entry.headers[h]}`); delete entry.headers[h]; }
      entry.headers[action.header] = action.value;
      ctx.changes.push(`Added header ${action.header}: ${action.value}`);
      break;
    }
    case 'toml_config': {
      const r0 = region();
      const inner = CONTAINER_CONFIG_DIR + action.file;
      // Our own mount of the file, if the config already has one: -v <host>/<file>:/etc/redpresets/<file>:ro
      const mounts = t === 'docker' ? args.slice(0, ctx.image).map((a, j) => /^(-v|--volume)$/.test(args[j - 1] || '') ? a : /^--volume=/.test(a) ? a.slice(9) : null) : [];
      const ourMount = mounts.find(v => v && v.split(':')[1] === inner);
      let at = -1;
      for (let j = r0; j < args.length; j++) if (is(args[j], action.flag)) { at = j; break; }
      if (at >= 0) {
        const raw = args[at].includes('=') ? args[at].slice(args[at].indexOf('=') + 1) : args[at + 1] || '';
        const ours = t === 'docker'
          ? raw === inner && ourMount && /:ro$/.test(ourMount) && ourMount.split(':')[0].endsWith('/' + action.file)
          : raw.endsWith('/' + action.file);
        if (ours) {
          // Our own output pasted back: the flag and file are ours. We still can't see the file.
          ctx.warnings.push(`Make sure ${t === 'docker' ? ourMount.split(':')[0] : raw} still contains:\n${action.snippet}`);
          break;
        }
        // We can't see the user's TOML, so we can't say it is read-only.
        ctx.unknownReason = `Already uses its own ${action.flag} file, which we can't see. Make sure it contains:\n${action.snippet}`;
        break;
      }
      const dir = ctx.format === 'servers' || ctx.client === 'cursor' ? '${workspaceFolder}/' : TOML_DIR_PLACEHOLDER;
      const p = dir + action.file;
      if (t === 'docker') {
        // The file lives on the host: mount it read-only and point the server at the container path.
        if (ourMount && /:ro$/.test(ourMount) && ourMount.split(':')[0].endsWith('/' + action.file)) {
          // The mount is already there (half of our own output): just point the server at it.
          args.splice(region(), 0, action.flag, inner); ctx.changes.push(`Added ${action.flag} ${inner}`);
          break;
        }
        if (ourMount) {
          ctx.unknownReason = `Something is already mounted at ${inner}. Docker won't start with two mounts there, so remove that one first`;
          break;
        }
        args.splice(ctx.image, 0, '-v', `${p}:${inner}:ro`); ctx.image += 2;
        ctx.changes.push(`Mounted ${p} into the container at ${inner} (read-only)`);
        args.splice(region(), 0, action.flag, inner); ctx.changes.push(`Added ${action.flag} ${inner}`);
      } else {
        args.splice(r0, 0, action.flag, p); ctx.changes.push(`Added ${action.flag} ${p}`);
      }
      if (dir === TOML_DIR_PLACEHOLDER) ctx.warnings.push(`Replace ${TOML_DIR_PLACEHOLDER} with the real folder. Use an absolute path: a relative path is resolved from the client's working directory, which differs between Claude Code, Codex and Cursor. (Cursor and VS Code can use \${workspaceFolder}/${action.file}.)`);
      ctx.files.push({ path: action.file, content: action.snippet, note: 'save it at the path the config points to' });
      break;
    }
    default: throw new Error('Unknown action ' + action.type);
  }
  if (action.note && ctx.changes.length > before) ctx.warnings.push(action.note);
  if (entry.args.length === 0 && !ctx.hadArgs) delete entry.args;
  return true;
}
// ---------- the allowlist gate ----------
// lockServer edits the entry, then vetEntry re-reads the result from scratch with a strict
// parser. "Read-only flag applied" (locked/already) is only reported when every part of the
// entry is a shape we know: the executable that actually runs is the rule's server, every
// option and variable is on a list, the read-only switch is there exactly once and nothing
// that undoes it is left. Anything else is "unknown" and the original entry is returned.
const STDIO_KEYS = new Set(['command', 'args', 'env', 'type', 'disabled', 'cwd', 'timeout', 'description', 'autoApprove', 'alwaysAllow']);
const HTTP_KEYS = new Set(['type', 'url', 'serverUrl', 'httpUrl', 'headers', 'disabled', 'timeout', 'description', 'autoApprove', 'alwaysAllow', 'oauth']);
const KEY_WHY = {
  headersHelper: '"headersHelper" runs a command that can set any header, including one that turns read-only off',
  envFile: '"envFile" loads variables from a file we can\'t see',
  env_file: '"env_file" loads variables from a file we can\'t see'
};
// Variables that change how a runner, interpreter or container CLI loads code or settings.
const DANGER_ENV = /^(NODE_|NPM_CONFIG_|NPX_|UV_|PIP_|PIPX_|PYTHON|VIRTUAL_ENV|CONDA|LD_|DYLD_|DOCKER_|PODMAN_|CONTAINERS?_|BUILDKIT|BUN_|DENO_|PNPM_|YARN_|COREPACK_|GEM_|RUBY|PERL|DOTNET_|COMPLUS_|CORECLR_|XDG_|(JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|GODEBUG|GOFLAGS|GOPATH|GOROOT|GOTOOLCHAIN|BASH_ENV|ENV|PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|SHELL|COMSPEC|TMPDIR|TEMP|TMP|SYSTEMROOT|PROMPT_COMMAND|IFS|PS4)$)/i;
const GLOBAL_ENV = new Set(('KUBECONFIG AWS_PROFILE AWS_REGION AWS_DEFAULT_REGION AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN ' +
  'NO_PROXY no_proxy LOG_LEVEL TZ LANG LC_ALL NO_COLOR FORCE_COLOR TERM DEBUG FASTMCP_LOG_LEVEL').split(' '));
// Variables that send the server's API calls somewhere else, or turn off the TLS check on
// them. A proxy or a look-alike endpoint can answer "read-only" while it changes things.
// NO_PROXY only sends traffic direct, so it stays allowed.
const REDIRECT_ENV = /^(GITHUB_HOST|K8S_SERVER|NODE_TLS_REJECT_UNAUTHORIZED)$|^(?!NO_PROXY$).*_PROXY$|_ENDPOINT_URL(_[A-Z0-9_]+)?$|_SKIP_TLS_VERIFY$/i;
// NAME_TOKEN, NAME_URL, …: credentials and addresses. The part before the suffix must not
// contain a word that could be a switch.
const CRED_SUFFIX = /^([A-Z][A-Z0-9_]*?)_(TOKEN|API_TOKEN|ACCESS_TOKEN|AUTH_TOKEN|PAT|KEY|API_KEY|SECRET|CLIENT_SECRET|CLIENT_ID|PASSWORD|USERNAME|USER|EMAIL|URL|BASE_URL|API_URL|URI|HOST|ENDPOINT|SERVER|ID|ORG|ORG_ID|ORGANIZATION|PROJECT|PROJECT_ID|ACCOUNT|ACCOUNT_ID|TENANT|TENANT_ID|SUBSCRIPTION_ID|REGION|PROFILE|NAMESPACE|CONTEXT|CLUSTER|SITE|DOMAIN|PORT|TIMEOUT)$/;
const RISKY_WORD = /WRITE|ALLOW|ENABLE|DISABLE|READ|MODE|TOOL|SAFE|DESTRUCT|ACCESS|PERMI|SCOPE|OPERATION|LEVEL|ADMIN|SKIP|CONFIG|FILE|DIR|PATH|POLICY|DENY|BLOCK|RESTRICT|FEATURE|ACTION|COMMAND|EXEC|DANGER|UNSAFE|PLUGIN|EXTENSION|LOAD|INCLUDE|EXCLUDE|FILTER|PRESET|LOCK/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Package runners, strict: only options that cannot change which code runs.
// --python takes a version request, a path or an executable name (docs.astral.sh/uv/concepts/
// python-versions). Only a plain version number is accepted: a path or name can run any program.
const PY_VER = /^\d+(\.\d+){0,2}$/;
const PY_VALUES = { '-p': PY_VER, '--python': PY_VER, '--color': /^(auto|always|never)$/, '--python-preference': /^(only-managed|managed|system|only-system)$/ };
const PY_HINT = { '-p': 'a plain Python version such as 3.12', '--python': 'a plain Python version such as 3.12', '--color': 'auto, always or never', '--python-preference': 'one of only-managed, managed, system, only-system' };
const S_NPX = { bool: new Set('-y --yes -q --quiet -s --silent --prefer-online --ignore-existing --offline --prefer-offline --no-install'.split(' ')), offline: new Set(['--offline', '--prefer-offline', '--no-install']), valued: new Set(['--loglevel']), pkg: new Set(['-p', '--package']), eco: 'npm' };
const S_UVX = { bool: new Set('-q --quiet -v --verbose -n --no-cache --refresh --reinstall -U --upgrade --native-tls --no-progress --isolated --managed-python --no-managed-python --no-python-downloads --offline'.split(' ')), offline: new Set(['--offline']), valued: new Set(['-p', '--python', '--color', '--python-preference']), values: PY_VALUES, hint: PY_HINT, pkg: new Set(['--from']), eco: 'pypi' };
const S_PIPX = { bool: new Set('--no-cache -q --quiet -v --verbose'.split(' ')), offline: new Set(), valued: new Set(['--python']), values: PY_VALUES, hint: PY_HINT, pkg: new Set(['--spec']), eco: 'pypi' };
const S_RUNNERS = { npx: [0, S_NPX], bunx: [0, S_NPX], pnpx: [0, S_NPX], 'npm exec': [1, S_NPX], 'npm x': [1, S_NPX], 'pnpm dlx': [1, S_NPX], 'bun x': [1, S_NPX], uvx: [0, S_UVX], 'uv tool run': [2, S_UVX], 'pipx run': [1, S_PIPX] };
const NPM_SPEC = /^((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(?:@([A-Za-z0-9.^~<>=*+_-]+))?$/i;
const PYPI_SPEC = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:(==|@|>=|~=)([A-Za-z0-9.*+!_-]+))?$/;
const strictSpec = (tok, eco) => {
  const m = String(tok).match(eco === 'npm' ? NPM_SPEC : PYPI_SPEC);
  return m ? { name: m[1], eco, op: eco === 'npm' ? (m[2] ? '@' : '') : m[2] || '', spec: (eco === 'npm' ? m[2] : m[3]) || '' } : null;
};
const BARE_EXE = /^[a-z0-9][a-z0-9._-]*$/i;

/** Strict runner parse → {pkg:{name,spec}, exe, start, offline} or {why}. */
function strictRunner(key, args) {
  const [skip, o] = S_RUNNERS[key];
  const pkgs = [];
  let offline = false, i = skip;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { i++; break; }
    if (!a.startsWith('-')) break;
    const eq = a.indexOf('='), name = eq > 0 ? a.slice(0, eq) : a, val = eq > 0 ? a.slice(eq + 1) : undefined;
    if (o.pkg.has(name)) { const v = val ?? args[++i]; if (v === undefined) return { why: `${key} ${a} has no value` }; pkgs.push(v); continue; }
    if (o.valued.has(name)) {
      const v = val ?? args[++i];
      if (v === undefined) return { why: `${key} ${a} has no value` };
      const ok = o.values?.[name];
      if (ok && !ok.test(v)) return { why: `${key} ${name} ${v} is not ${o.hint?.[name] || 'a value we accept'}, and it can change which code runs` };
      continue;
    }
    if (o.bool.has(name) && val === undefined) { if (o.offline.has(name)) offline = true; continue; }
    return { why: `${key} ${a} is a runner option we haven't checked` };
  }
  if (i >= args.length) return { why: `${key} has no package to run` };
  if (pkgs.length > 1) return { why: `${key} installs more than one package (${pkgs.join(', ')}), so we can't tell which code runs` };
  const exeTok = args[i];
  if (pkgs.length) {
    const pkg = strictSpec(pkgs[0], o.eco);
    if (!pkg) return { why: `${key} installs ${pkgs[0]}, which is not a plain registry package` };
    if (!BARE_EXE.test(exeTok)) return { why: `${key} runs ${exeTok}, which is not a plain command name` };
    return { pkg, exe: exeTok, start: i + 1, offline, viaOpt: true, runner: key };
  }
  const pkg = strictSpec(exeTok, o.eco);
  if (!pkg) return { why: `${key} runs ${exeTok}, which is not a plain registry package` };
  return { pkg, exe: pkg.name.split('/').pop(), start: i + 1, offline, viaOpt: false, runner: key };
}

const S_DOCKER_BOOL = new Set('-i --interactive -t --tty --rm --init -d --detach -q --quiet --read-only --no-healthcheck --sig-proxy'.split(' '));
const S_DOCKER_VAL = new Set(('-e --env --name --network --net -p --publish -u --user --platform --cap-drop --cap-add ' +
  '--security-opt -m --memory --memory-swap --cpus --pids-limit --ulimit --shm-size --tmpfs -h --hostname -l --label --log-driver --log-opt --restart ' +
  '--stop-timeout --stop-signal --pull -v --volume --mount -a --attach').split(' '));
const DOCKER_NETWORK_OK = new Set(['bridge', 'default', 'none']);
const DOCKER_WHY = {
  '--add-host': 'points a host name at an address we can\'t check',
  '--dns': 'uses a name server we can\'t check',
  '--dns-search': 'changes how host names resolve',
  '--dns-option': 'changes how host names resolve',
  '-w': 'starts the server in another folder, where it may pick up other code or settings',
  '--workdir': 'starts the server in another folder, where it may pick up other code or settings',
  '--env-host': 'passes your whole environment into the container, including any variable that turns writes back on',
  '--env-file': 'loads variables from a file we can\'t see',
  '--entrypoint': 'replaces the server\'s own start command',
  '--privileged': 'is an option we don\'t accept on a locked server',
  '--volumes-from': 'mounts volumes we can\'t see'
};
// Mount targets we accept: cloud and cluster credentials, and our own config folder.
const MOUNT_OK = /(^|\/)\.kube(\/|$)|(^|\/)kubeconfig[^/]*$|(^|\/)\.aws(\/|$)|(^|\/)\.azure(\/|$)|(^|\/)\.config\/gcloud(\/|$)|^\/etc\/redpresets\/[A-Za-z0-9._-]+$/;
/** /a//b/./c/ and /a/b/. → /a/b/c and /a/b, so the check sees the real target. */
function normMount(p) {
  let s = String(p).replace(/\/{2,}/g, '/');
  while (/\/\.(\/|$)/.test(s)) s = s.replace(/\/\.(\/|$)/, '/');
  s = s.replace(/\/{2,}/g, '/');
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}
function mountTarget(kind, v) {
  if (kind === 'mount') {
    const m = String(v).split(',').map(p => p.split('=')).find(([k]) => /^(target|dst|destination)$/.test(k));
    return m ? m[1] : '';
  }
  const parts = String(v).replace(/^[A-Za-z]:\\/, 'X').split(':');
  return parts.length >= 2 ? parts[1] : parts[0];
}

/** Strict container parse → {image, start, envs:[{key,value}], pulls:[]} or {why}. */
function strictContainer(cli, args) {
  // Global options (--context, -H, --config, …) pick another engine or settings file, and
  // `container run` is where those wrappers live; we only lock a plain `<cli> run`.
  if (args[0]?.startsWith('-')) return { why: `${cli} ${args[0]} is a global option, and it can point ${cli} at another engine or settings` };
  if (args[0] === 'container') return { why: `${cli} container run: use plain "${cli} run" so we can read the rest` };
  if (args[0] !== 'run') return { why: `${cli} ${args[0] ?? ''} is not a plain "${cli} run"` };
  let i = 1;
  const envs = [], pulls = [];
  const take = (name, v) => {
    if (name === '-e' || name === '--env') {
      const eq = v.indexOf('='), key = eq < 0 ? v : v.slice(0, eq);
      if (!ENV_NAME.test(key)) return `${cli} -e ${v} is not a plain variable name`;
      envs.push({ key, value: eq < 0 ? undefined : v.slice(eq + 1) });
    } else if (name === '--pull') pulls.push(v);
    else if ((name === '--network' || name === '--net') && !DOCKER_NETWORK_OK.has(v)) return `${cli} ${name} ${v} joins a network we can't check (bridge, default or none are fine)`;
    else if (name === '-v' || name === '--volume' || name === '--mount') {
      const raw = mountTarget(name === '--mount' ? 'mount' : 'v', v);
      if (raw.split(/[\\/]/).includes('..')) return `${cli} mounts something at ${raw}, and ".." can reach any folder`;
      const t = normMount(raw);
      if (!MOUNT_OK.test(t)) return `${cli} mounts something at ${t || v}, a path we haven't checked`;
    }
    return null;
  };
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { i++; break; }
    if (!a.startsWith('-') || a === '-') break;
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), name = eq > 0 ? a.slice(0, eq) : a;
      if (DOCKER_WHY[name]) return { why: `${cli} ${name} ${DOCKER_WHY[name]}` };
      if (S_DOCKER_VAL.has(name)) {
        const v = eq > 0 ? a.slice(eq + 1) : args[++i];
        if (v === undefined) return { why: `${cli} ${a} has no value` };
        const bad = take(name, v); if (bad) return { why: bad };
        continue;
      }
      if (S_DOCKER_BOOL.has(name) && eq < 0) continue;
      return { why: `${cli} ${a} is a run option we haven't checked` };
    }
    // Short options, alone or combined: -i, -it, -ie KEY, -ieKEY=V, -p8080:80
    const letters = a.slice(1);
    for (let k = 0; k < letters.length; k++) {
      const f = '-' + letters[k];
      if (DOCKER_WHY[f]) return { why: `${cli} ${f} ${DOCKER_WHY[f]}` };
      if (S_DOCKER_BOOL.has(f)) continue;
      if (S_DOCKER_VAL.has(f)) {
        const rest = letters.slice(k + 1).replace(/^=/, '');
        const v = rest || args[++i];
        if (v === undefined) return { why: `${cli} ${a} has no value` };
        const bad = take(f, v); if (bad) return { why: bad };
        k = letters.length; continue;
      }
      return { why: `${cli} ${a} has an option we haven't checked (-${letters[k]})` };
    }
  }
  if (i >= args.length) return { why: `${cli} run has no image` };
  return { image: args[i], start: i + 1, envs, pulls };
}

/** Is this the rule's executable? `how` is a short description for the message. */
function exeMatches(rule, l) {
  const ids = rule.ids || {};
  if (l.kind === 'runner') return !!pkgIdentity(ids, l.runner, l.pkg.name, l.viaOpt ? l.exe : undefined);
  if (l.kind === 'docker') return imageIdentity(ids, l.image, l.cli);
  if (l.kind === 'direct') return exeIdentity(ids, l.exe);
  return false;
}

/** Which switches the rule's actions require on this transport. */
function requirements(rule, transport, sub) {
  const req = { bool: new Map(), value: new Map(), absent: new Set(), optional: new Set(), setEnv: new Map(), removeEnv: new Set(), header: null };
  const go = rule.flag_style === 'go';
  const fname = a => flagOf(a, go)?.name || a;
  for (const a of rule.actions || []) {
    if (a.when && !(a.when === transport || (a.when === 'http' && transport === 'proxy'))) continue;
    const remote = transport === 'http' || transport === 'proxy';
    if (remote !== (a.type === 'set_header')) continue;
    switch (a.type) {
      case 'append_arg': {
        if (a.only_after_subcommand && !sub) break;
        const f = flagOf(a.arg, go);
        if (f && f.value !== undefined) req.value.set(f.name, f.value); else req.bool.set(fname(a.arg), true);
        break;
      }
      case 'set_flag_value': req.value.set(fname(a.flag), a.value); break;
      case 'toml_config': req.value.set(fname(a.flag), { endsWith: a.file }); break;
      case 'remove_args': for (const x of a.args) req.absent.add(fname(x)); break;
      case 'keep_flag': req.optional.add(fname(a.flag)); break;
      case 'set_env': for (const [k, v] of Object.entries(a.env)) req.setEnv.set(k.toUpperCase(), { key: k, value: v }); break;
      case 'remove_env': for (const k of a.keys) req.removeEnv.add(k.toUpperCase()); break;
      case 'set_header': req.header = { name: a.header, value: a.value }; break;
    }
  }
  // A flag the rule removes in every other form and then sets itself (--allow-write-tools=).
  for (const k of [...req.value.keys(), ...req.bool.keys()]) req.absent.delete(k);
  return req;
}

function vetEnvName(k, rule, req) {
  const U = k.toUpperCase();
  if (DANGER_ENV.test(k)) return `${k} changes how the server's runtime loads code or settings`;
  if (REDIRECT_ENV.test(k) || (rule.vet?.redirect_env || []).includes(U)) return `${k} can send the server's calls, and its credential, to another host or skip the TLS check`;
  if (req.removeEnv.has(U)) return `${k} can turn writes back on`;
  const set = req.setEnv.get(U);
  if (set) return set.key === k ? null : `${k} is a different spelling of ${set.key}, and some systems treat them as the same variable`;
  const known = rule.vet?.env || [];
  if (known.includes(k) || GLOBAL_ENV.has(k)) return null;
  const m = k.match(CRED_SUFFIX);
  if (m && !RISKY_WORD.test(m[1])) return null;
  return `${k} is a variable we haven't checked for ${rule.name}`;
}

/** Vet the server's own arguments (after the executable or image). */
function vetArgs(args, rule, req, sub) {
  const go = rule.flag_style === 'go';
  const fname = a => flagOf(a, go)?.name || a;
  const v = rule.vet || {};
  const valued = new Set([...(rule.value_flags || []), ...(v.value_flags || []), ...(v.legacy_flags || [])].map(fname));
  for (const k of req.value.keys()) valued.add(k);
  const bools = new Set([...(v.flags || [])].map(fname));
  for (const k of req.bool.keys()) bools.add(k);
  for (const k of req.optional) bools.add(k);
  const pats = (v.flag_patterns || []).map(p => new RegExp(p));
  const seenB = new Map(), seenV = new Map();
  for (let i = sub; i < args.length; i++) {
    const a = args[i];
    if (a === '--' || a === '-' || !a.startsWith('-')) return `"${a}" is an argument we haven't checked for ${rule.name}`;
    const f = flagOf(a, go);
    if (!f) return `"${a}" is an argument we haven't checked`;
    if (!go && /^-[^-]/.test(a) && f.name.length > 2 && !valued.has(f.name) && !bools.has(f.name)) return `"${a}" combines short options we haven't checked`;
    if (req.absent.has(f.name)) return `${a} is still there and turns writes back on`;
    if (valued.has(f.name)) {
      const val = f.value ?? args[++i];
      if (val === undefined) return `${a} has no value`;
      if (seenV.has(f.name)) seenV.get(f.name).push(val); else seenV.set(f.name, [val]);
    } else if (bools.has(f.name) || pats.some(p => p.test(f.name))) {
      if (f.value !== undefined && !BOOLISH.test(f.value)) return `${a} has a value we can't read as on or off`;
      if (seenB.has(f.name)) seenB.get(f.name).push(f.value); else seenB.set(f.name, [f.value]);
    } else return `${a} is an option we haven't checked for ${rule.name}`;
  }
  for (const k of req.bool.keys()) {
    const s = seenB.get(k) || [];
    if (s.length !== 1) return s.length ? `${k} appears ${s.length} times` : `${k} is missing`;
    if (s[0] !== undefined && FALSY.test(s[0])) return `${k} is turned off`;
  }
  for (const k of req.optional) {
    const s = seenB.get(k) || [];
    if (s.length > 1) return `${k} appears ${s.length} times`;
    if (s.length && s[0] !== undefined && FALSY.test(s[0])) return `${k} is turned off`;
  }
  for (const [k, want] of req.value) {
    const s = seenV.get(k) || [];
    if (s.length !== 1) return s.length ? `${k} appears ${s.length} times` : `${k} is missing`;
    if (typeof want === 'string' ? s[0] !== want : !String(s[0]).endsWith(want.endsWith)) return `${k} is ${s[0]}, not the read-only value`;
  }
  return null;
}

function vetUrl(raw, rule) {
  const p = parseServerUrl(raw);
  if (p.why) return p.why;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(p.url.hostname);
  if (p.url.protocol !== 'https:' && !local) return 'the URL is not https';
  if (!(rule.ids?.urls || []).some(r => re(r).test(p.hostPath))) return `${p.url.hostname} is not a host we know for ${rule.name}`;
  return null;
}

function vetHeaders(pairs, rule, req) {
  const known = new Set(['authorization', ...(rule.vet?.headers || []).map(h => h.toLowerCase())]);
  const seen = new Map();
  for (const [k, val] of pairs) {
    const lk = String(k).toLowerCase();
    if (!/^[A-Za-z0-9-]+$/.test(k)) return `the header name "${k}" is not plain`;
    if (lk !== req.header.name.toLowerCase() && !known.has(lk)) return `the ${k} header is one we haven't checked for ${rule.name}`;
    if (seen.has(lk)) return `the ${k} header is set more than once, in different spellings`;
    seen.set(lk, String(val));
  }
  const got = seen.get(req.header.name.toLowerCase());
  if (got === undefined) return `the ${req.header.name} header is missing`;
  if (got.trim().toLowerCase() !== String(req.header.value).toLowerCase()) return `${req.header.name} is "${got}", not "${req.header.value}"`;
  return null;
}

const MCP_REMOTE_VAL = new Set(['--transport', '--host', '--resource']);
const MCP_REMOTE_BOOL = new Set(['--debug', '--silent']);

/** null when `entry` is exactly a shape we know is locked by `rule`; otherwise why not. */
export function vetEntry(entry, rule) {
  if (!isObj(entry) || !rule) return 'this is not a server entry we know';
  for (const k of Object.keys(entry)) if (KEY_WHY[k]) return KEY_WHY[k];
  const l = launchOf(entry);
  if (l.kind === 'http') {
    for (const k of Object.keys(entry)) if (!HTTP_KEYS.has(k)) return `"${k}" is a setting we haven't checked`;
    if ('headers' in entry && !isObj(entry.headers)) return '"headers" is not an object';
    const req = requirements(rule, 'http', false);
    if (!req.header) return `we don't know a read-only header for ${rule.name}`;
    return vetUrl(l.url, rule) || vetHeaders(Object.entries(entry.headers || {}), rule, req);
  }
  if (l.kind !== 'proxy' && l.kind !== 'container' && l.kind !== 'runner' && l.kind !== 'direct') return 'we can\'t tell how this server starts';
  for (const k of Object.keys(entry)) if (!STDIO_KEYS.has(k)) return `"${k}" is a setting we haven't checked`;
  if ('type' in entry && String(entry.type).toLowerCase() !== 'stdio') return `"type" is ${entry.type}`;
  const args = argsOf(entry);
  const env = isObj(entry.env) ? entry.env : {};
  const cmd = basename(entry.command.trim());
  let s;
  if (CONTAINER_CLIS.has(cmd) || (cmd === 'lima' && args[0] === 'nerdctl')) {
    const off = cmd === 'lima' ? 1 : 0;
    const c = strictContainer(off ? 'lima nerdctl' : cmd, args.slice(off));
    if (c.why) return c.why;
    s = { kind: 'docker', cli: off ? 'nerdctl' : cmd, image: c.image, start: c.start + off, envs: c.envs, pulls: c.pulls };
  } else if (runnerKey(cmd, args) && S_RUNNERS[runnerKey(cmd, args)]) {
    const r = strictRunner(runnerKey(cmd, args), args);
    if (r.why) return r.why;
    s = { kind: 'runner', ...r };
  } else if (runnerKey(cmd, args)) {
    return `${runnerKey(cmd, args)} is a runner we haven't checked`;
  } else {
    s = { kind: 'direct', exe: entry.command, start: 0 };
  }
  if (typeof entry.cwd === 'string' && s.kind === 'runner') return '"cwd" can make the runner pick up a local copy of the package';
  // mcp-remote: a local bridge to the rule's hosted server
  if (l.kind === 'proxy') {
    if (s.kind !== 'runner' || normPkg(s.pkg.name) !== 'mcp-remote' || s.viaOpt) return 'mcp-remote is not started in a way we know';
    const req = requirements(rule, 'proxy', false);
    if (!req.header) return `we don't know a read-only header for ${rule.name}`;
    const rest = args.slice(s.start);
    const urlBad = vetUrl(rest[0], rule);
    if (urlBad) return urlBad;
    const headers = [];
    let port = 0;
    for (let i = 1; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--header') { const h = HEADER_ARG.exec(rest[++i] ?? ''); if (!h) return 'an mcp-remote --header we can\'t read'; headers.push([h[1], h[2].trim()]); continue; }
      if (MCP_REMOTE_VAL.has(a)) { if (rest[++i] === undefined) return `${a} has no value`; continue; }
      if (MCP_REMOTE_BOOL.has(a)) continue;
      if (/^\d{2,5}$/.test(a) && !port++) continue;
      return `mcp-remote ${a} is an option we haven't checked`;
    }
    for (const k of Object.keys(env)) { const bad = vetEnvName(k, rule, req); if (bad) return bad; }
    return vetHeaders(headers, rule, req);
  }
  if (!exeMatches(rule, s)) {
    if (s.kind === 'direct') return `the command "${s.exe}" is not exactly ${(rule.ids?.exe || []).map(x => `"${x}"`).join(' or ')}, so we can't be sure which program runs`;
    if (s.kind === 'docker' && s.cli !== 'docker' && imageRef(s.image) && !imageRef(s.image).qualified) return `${s.cli} can look up a short image name on any registry in its list, so give the full name (${(rule.ids?.oci || [])[0] || 'registry/namespace/repo'})`;
    return `the program that actually runs (${s.kind === 'docker' ? s.image : s.viaOpt ? `${s.exe} from ${s.pkg.name}` : s.pkg.name}) is not ${rule.name} as published by its project`;
  }
  // subcommand
  const subs = (rule.subcommands || []).map(x => x.split(' ')).sort((a, b) => b.length - a.length);
  const srv = args.slice(s.start);
  const words = subs.find(w => w.every((x, j) => srv[j] === x));
  if (rule.subcommand_required && !words) return `${rule.name} only starts its server with \`${rule.subcommands.join('` or `')}\`, and this config doesn't have it`;
  const transport = s.kind === 'docker' ? 'docker' : 'stdio';
  const req = requirements(rule, transport, !!words);
  const argBad = vetArgs(srv, rule, req, words ? words.length : 0);
  if (argBad) return argBad;
  // environment
  if (s.kind === 'docker') {
    for (const k of Object.keys(env)) if (DANGER_ENV.test(k)) return `${k} changes how ${cmd} itself runs`;
    for (const k of Object.keys(env)) if (REDIRECT_ENV.test(k)) return `${k} can send ${cmd}'s pulls through another host or skip the TLS check`;
    const eff = new Map();
    for (const e of s.envs) {
      const bad = vetEnvName(e.key, rule, req); if (bad) return bad;
      eff.set(e.key, e.value !== undefined ? e.value : Object.hasOwn(env, e.key) ? env[e.key] : undefined);
    }
    for (const k of Object.keys(env)) if (req.removeEnv.has(k.toUpperCase())) return `${k} can turn writes back on`;
    for (const { key, value } of req.setEnv.values()) if (eff.get(key) !== value) return `${key} is not passed into the container as ${value}`;
  } else {
    for (const k of Object.keys(env)) { const bad = vetEnvName(k, rule, req); if (bad) return bad; }
    for (const { key, value } of req.setEnv.values()) if (env[key] !== value) return `${key} is not ${value}`;
  }
  if (!req.bool.size && !req.value.size && !req.setEnv.size && !req.removeEnv.size && !req.absent.size) return `we don't know a read-only switch for ${rule.name} run this way`;
  // version floor (CVE fixes)
  const mv0 = rule.min_version;
  if (mv0 && floorApplies(mv0, s.kind === 'docker' ? 'oci' : s.kind === 'runner' ? ecoOf(s.runner) : 'exe')) {
    const mv = { ...mv0, version: floorOf(mv0, s.kind === 'docker' ? 'oci' : s.kind === 'runner' ? ecoOf(s.runner) : '') };
    if (s.kind === 'docker') {
      const ref = imageRef(s.image);
      if (!ref || ref.digest) return 'the image is pinned by digest, so we can\'t tell the version';
      const tag = ref.tag;
      if (!tag || tag === 'latest') { if (s.pulls.length !== 1 || s.pulls[0] !== 'always') return `an untagged image needs --pull=always, or it can be an old local copy older than ${mv.version}`; }
      else { const v = versionVerdict({ kind: 'docker', spec: tag }, mv.version, mv0); if (v.ok !== true) return v.own ? v.why : `image tag ${tag} may be older than ${mv.version}`; }
    } else if (s.kind === 'runner') {
      if (normPkg(s.pkg.name) !== normPkg(mv.package)) return `we can't tell which version of ${mv.package} runs`;
      const v = versionVerdict({ kind: 'pkg', eco: ecoOf(s.runner), ...s.pkg }, mv.version, mv0);
      if (v.ok !== true) return v.own ? v.why : `${s.pkg.name}${s.pkg.op || '@'}${s.pkg.spec || '(no version)'} may be older than ${mv.version}`;
    } else return `we can't tell which version of ${mv.package} is installed`;
  }
  // A flag that releases before dropped_in need (keep_flag add_below).
  for (const a of rule.actions || []) {
    if (a.type !== 'keep_flag' || !a.add_below || !a.dropped_in || (a.when && a.when !== transport)) continue;
    const ref = s.kind === 'docker' ? imageRef(s.image) : null;
    const pin = s.kind === 'docker' ? (ref ? { kind: 'docker', spec: ref.tag, digest: !!ref.digest } : null) : s.kind === 'runner' ? { kind: 'pkg', eco: ecoOf(s.runner), ...s.pkg } : null;
    if (pin && exactBelow(pin, a.dropped_in) && !srv.includes(a.flag)) return `${a.flag} is missing, and releases before ${a.dropped_in} need it`;
  }
  return null;
}

export const TOML_DIR_PLACEHOLDER = '/absolute/path/to/';
const CONTAINER_CONFIG_DIR = '/etc/redpresets/';

// locked/already: a documented read-only switch is set (not sandbox-tested).
// readonly: the vendor documents the server as read-only; identified by name.
const LOCKED = new Set(['locked', 'already', 'readonly']);
export const isLocked = status => LOCKED.has(status);
export const flagApplied = status => status === 'locked' || status === 'already';

function shapeProblem(entry) {
  if (!isObj(entry)) return 'This entry is not an object, so no client can start it.';
  if (!SERVER_KEYS.some(k => k in entry)) return 'No "command" or "url", so no client can start it.';
  if ('args' in entry && !Array.isArray(entry.args)) return '"args" must be an array of strings. We left this entry unchanged.';
  if (Array.isArray(entry.args) && entry.args.length > MAX_ARGS) return `"args" has ${entry.args.length} items. The limit is ${MAX_ARGS}, and no real server needs that many. We left this entry unchanged.`;
  if (Array.isArray(entry.args) && entry.args.some(a => typeof a !== 'string')) return '"args" has non-string items. Quote every argument. We left this entry unchanged.';
  if ('env' in entry && !isObj(entry.env)) return '"env" must be an object. We left this entry unchanged.';
  if ('headers' in entry && !isObj(entry.headers)) return '"headers" must be an object. We left this entry unchanged.';
  if ('command' in entry && typeof entry.command !== 'string') return '"command" must be a string. We left this entry unchanged.';
  for (const k of URL_KEYS) if (k in entry && typeof entry[k] !== 'string') return `"${k}" must be a string. We left this entry unchanged.`;
  for (const k of ['env', 'headers']) if (isObj(entry[k]) && Object.values(entry[k]).some(v => typeof v !== 'string')) return `Every value in "${k}" must be a string (quote numbers and true/false). We left this entry unchanged.`;
  return null;
}

/** Find the version spec that runs: the image tag for docker, or the package token the
 *  runner installs (`pkg@x`, `pkg==x`, `--from=pkg>=x`). Null for a direct command. */
function versionPin(entry, transport, pkg, image, launch) {
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  if (transport === 'docker') {
    const ref = imageRef(args[image] || '');
    if (!ref) return null;
    return { index: image, kind: 'docker', spec: ref.tag, digest: !!ref.digest };
  }
  if (launch?.kind !== 'runner') return null;
  const p = launch.pkgs.find(x => normPkg(x.name) === normPkg(pkg));
  if (!p) return null;
  const arg = args[p.i];
  return { index: p.i, kind: 'pkg', eco: ecoOf(launch.runner), name: p.raw, op: p.op, spec: p.spec, prefix: arg.slice(0, arg.length - p.tok.length), fromOpt: !!p.fromOpt };
}

/** The one release a pin names (npm x.y.z or ^0.0.z, pypi ==x.y.z, docker tag x.y.z), or null for a range. */
function exactVersion(pin) {
  if (!pin) return null;
  let s = pin.spec || '';
  if (pin.kind === 'docker') { if (pin.digest || !/^v?\d+\.\d+\.\d+$/.test(s)) return null; }
  else if (pin.eco === 'npm') { if (/^\^0\.0\.\d+$/.test(s)) s = s.slice(1); if (pin.op !== '@' || !/^v?\d+\.\d+\.\d+$/.test(s)) return null; }
  else if ((pin.op !== '==' && pin.op !== '@') || !/^\d+\.\d+\.\d+$/.test(s)) return null;
  return s.replace(/^v/, '');
}
/** True when the pin names one release older than `ver`. */
function exactBelow(pin, ver) {
  const v = exactVersion(pin);
  return !!v && cmpVersion(v, ver) < 0;
}
/** min_version.only limits the floor to some ecosystems (npm, pypi, oci, exe). */
function floorApplies(mv, eco) {
  return !mv.only || mv.only.includes(eco);
}
/** The exact release we write when a pin must change: the rule's checked pin for that
 *  ecosystem when it meets the floor, else the floor itself. */
function pinTarget(rule, eco, floor) {
  const p = rule.pin?.[eco];
  return p && cmpVersion(p, floor) >= 0 ? p : floor;
}
const DOCKER_VER_TAG = /^v?\d+\.\d+(\.\d+)?$/;
/** Decide whether a version spec is safe. Returns {ok, why}. */
function versionVerdict(pin, min, mv = {}) {
  if (!pin) return { ok: false, why: 'We can\'t tell which version this command is.' };
  let s = pin.spec;
  if (pin.kind === 'docker') {
    if (pin.digest) return { ok: false, why: 'Pinned by digest, so we cannot tell the version.' };
    if (!s || s === 'latest') return { ok: 'pull', why: '' };
    // Image tags are free text: 20250101, 4 or a commit hash are not release versions.
    if (!DOCKER_VER_TAG.test(s)) return { ok: false, why: `Image tag "${s}" is not a release version (like 1.2.3), so we can't tell which release it is.` };
  } else {
    if (!s) return { ok: false, why: 'No version pinned, so npx or uvx can run an old copy from node_modules or a cache.' };
    if (s === 'latest') return { ok: false, why: '@latest is whatever the registry calls latest today, and npx or uvx can still run an old cached copy.' };
    if (pin.op === '>=' || pin.op === '~=') s = '>=' + s;
    else if (pin.op && pin.op !== '@' && pin.op !== '==') return { ok: false, why: `"${pin.op}${s}" is not a version we can compare.` };
  }
  const range = s.match(/^(\^|~|>=)\s*(.+)$/);
  const v = parseVer(range ? range[2] : s);
  if (!v) return { ok: false, why: `"${s}" is not a version we can compare.` };
  if (v.pre) return { ok: false, why: `${s} is a prerelease.` };
  const base = (range ? range[2] : s).replace(/^v/, '');
  if (cmpVersion(base, min) < 0) return { ok: false, why: `Pinned to ${base}${range ? ' (or a later version in that range)' : ''}.` };
  // broken: single releases at or above the floor that don't work (e.g. published without code).
  // A ^0.x or ~ range stays inside that minor line, so it can only ever install the broken release too.
  if (mv.broken?.[base] && (exactVersion(pin) || (range && range[1] !== '>=' && (range[1] === '~' || /^v?0\./.test(base))))) return { ok: false, own: true, why: `${base} ${mv.broken[base]}` };
  // ranges_from: a range that reaches back below this release can run one of those
  // releases from a cache, so only an exact pin is safe there.
  if (mv.ranges_from && !exactVersion(pin) && cmpVersion(base, mv.ranges_from) < 0)
    return { ok: false, own: true, why: `"${pin.spec}" is a range, so ${pin.kind === 'docker' ? 'the tag can point at' : 'npx or uvx can run a cached copy of'} any release in it from ${base} up. ${mv.ranges_reason || ''}`.trim() };
  return { ok: true, why: '' };
}


const ENV_ACTIONS = new Set(['set_env', 'remove_env']);
/**
 * Lock down one server entry. Returns {entry, result}.
 * result.status: locked | already | readonly | no-readonly | unsafe-version | unknown | deprecated | invalid
 * result.reason (unknown only): shell | proxy | docker | runner | env-file | config
 * opts.format: 'mcpServers' | 'servers'; opts.client: 'cursor' to use ${workspaceFolder}
 */
export function lockServer(name, original, rules, opts = {}) {
  const problem = shapeProblem(original);
  const launch = problem ? { kind: 'invalid' } : launchOf(original);
  const transport = transportOf(original);
  const ctx = { transport, launch, changes: [], already: [], warnings: [], files: [], hadArgs: isObj(original) && Array.isArray(original.args), format: opts.format, client: opts.client };
  if (problem) {
    ctx.warnings.push(problem);
    return { entry: original, result: { name, transport, tool: null, status: 'invalid', ctx } };
  }
  const entry = JSON.parse(JSON.stringify(original));
  const result = { name, transport, tool: null, ctx };
  const unknown = (reason, msg, out = original) => { result.status = 'unknown'; result.reason = reason; ctx.warnings.unshift(msg); return { entry: out, result }; };
  // Tools that start other servers (the Docker MCP Gateway): matched on the exact argv,
  // before the container parse, because `docker mcp gateway run` is not `docker run`.
  const gate = rules.find(r => r.ids?.argv && (r.actions || []).length === 0 && claims(r, { kind: 'none' }, original));
  if (gate) {
    result.tool = { slug: gate.slug, name: gate.name, default_class: gate.default_class, flags: gate.flags || [] };
    return unknown('gateway', `This is ${gate.name}. It starts other servers from its own catalog, so their read-only switches live in the gateway's settings, not in this file. We changed nothing and added it to the deny list. How to set it up read-only: /tools/${gate.slug}/`);
  }
  if (launch.kind === 'wrapped') {
    return unknown(launch.reason || 'shell', `Started through ${launch.why}. Flags we add would land on the wrapper, not the server, and the wrapper can set its own variables, so we can't verify or lock it. We changed nothing. Run the server directly (command + args) and paste again.`);
  }
  if (launch.kind === 'unknown') {
    return unknown(launch.reason, `We can't lock this: ${launch.why}. We changed nothing.${launch.reason === 'docker' ? ' Use a plain `docker run` with --flag=value forms for options and paste again.' : ' Paste the plain command that starts the server.'}`);
  }
  if ((launch.kind === 'http' || launch.kind === 'proxy') && !hostPath(launch.url)) {
    const why = parseServerUrl(launch.url).why;
    return unknown('url', `We can't lock this: ${why}. We read URLs the way browsers and Node do, and we only match a server when its URL is plain. We changed nothing and added it to the deny list.`);
  }
  const rule = identify(entry, rules, launch);
  if (rule) result.tool = { slug: rule.slug, name: rule.name, default_class: rule.default_class, flags: rule.flags || [] };
  if (!rule) {
    result.status = 'unknown';
    ctx.warnings.push('Not in our directory. We cannot tell whether it can write. Check its docs for a read-only mode and use a read-only credential.');
    return { entry, result };
  }
  if (rule.status === 'deprecated' || rule.status === 'archived') {
    result.status = 'deprecated';
    ctx.warnings.push(`${rule.name} is ${rule.status}. ${rule.superseded_by ? 'Replace it with ' + rule.superseded_by.label + '.' : 'Remove it.'}`);
    return { entry, result };
  }
  if (transport === 'docker') ctx.image = splitShortClusters(entry.args, launch.run + 1, launch.image, ctx);
  const actions = rule.actions || [];
  const fits = a => !a.when || a.when === transport || (a.when === 'http' && transport === 'proxy');
  // An env file can set any variable, including the one that turns writes back on.
  const envFile = launch.envFile ?? (typeof entry.envFile === 'string' ? entry.envFile : null);
  if (envFile !== null && actions.some(a => ENV_ACTIONS.has(a.type) && fits(a))) {
    return unknown('env-file', `Loads variables from an env file (${envFile || '--env-file'}) that we can't see, and ${rule.name}'s read-only switch is a variable that file could override. We changed nothing. Move the variables into "env" (or check the file yourself) and paste again.`);
  }
  // Options that load settings we can't see and that override what we would set.
  const go = rule.flag_style === 'go';
  const r0 = Array.isArray(entry.args) ? serverRegion(entry, rule, ctx) : 0;
  for (const ref of rule.refuse_args || []) {
    if ((entry.args || []).some((a, j) => j >= r0 && flagOf(a, go)?.name === ref.arg)) {
      return unknown('config', `Uses ${ref.arg}, ${ref.why}`);
    }
  }
  let applied = 0;
  for (const a of actions) if (applyAction(entry, a, ctx, rule)) applied++;
  if (isObj(entry.env) && !Object.keys(entry.env).length && !(isObj(original.env))) delete entry.env;
  if (isObj(entry.env) && !Object.keys(entry.env).length && isObj(original.env) && Object.keys(original.env).length) delete entry.env;
  let unsafe = null;
  const launchEco = transport === 'docker' ? 'oci' : launch.kind === 'runner' ? ecoOf(launch.runner) : 'exe';
  if (rule.min_version && floorApplies(rule.min_version, launchEco) && applied && transport !== 'http' && transport !== 'proxy') {
    const mv0 = rule.min_version;
    const pin = versionPin(entry, transport, mv0.package, ctx.image, launch);
    const mv = { ...mv0, version: floorOf(mv0, pin?.kind === 'docker' ? 'oci' : pin?.eco) };
    const verdict = versionVerdict(pin, mv.version, mv0);
    if (verdict.ok === 'pull') {
      // Only --pull=always guarantees a fresh image: replace never/missing and duplicates.
      const a = entry.args;
      const pulls = [];
      for (let i = launch.run + 1; i < ctx.image; i++) {
        if (/^--pull=/.test(a[i])) pulls.push([i, 1]);
        else if (a[i] === '--pull') { pulls.push([i, 2]); i++; }
        else if (DOCKER_VALUED.has(a[i])) i++;
      }
      if (!(pulls.length === 1 && pulls[0][1] === 1 && a[pulls[0][0]] === '--pull=always')) {
        for (const [i, n] of pulls.reverse()) { ctx.changes.push(`Removed ${a.slice(i, i + n).join(' ')}`); a.splice(i, n); ctx.image -= n; }
        a.splice(ctx.image, 0, '--pull=always'); ctx.image++;
        ctx.changes.push('Added --pull=always (an untagged image can be an old local copy)');
      }
      ctx.warnings.push(`Needs ${mv.version} or later: ${mv.reason}`);
    } else if (!verdict.ok) {
      unsafe = verdict.own
        ? `${verdict.why} We deny this server until it runs ${mv0.ranges_from ? 'one exact release' : 'a release we checked'}.`
        : `${verdict.why} ${mv.reason} Until you run ${mv.version} or later, the read-only switch is not enforced, so we deny this server.`;
      // One exact release, never a range: a range lets npx or uvx reuse an old cached copy,
      // and ">" in an argument is a redirect when a Windows client starts the server through cmd.exe.
      const exact = pinTarget(rule, pin?.eco, mv.version);
      if (pin && pin.kind === 'pkg' && (pin.eco === 'npm' || pin.fromOpt)) {
        const before = entry.args[pin.index];
        entry.args[pin.index] = `${pin.prefix}${pin.name}${pin.eco === 'npm' ? '@' : '=='}${exact}`;
        ctx.changes.push(`Changed ${before} → ${entry.args[pin.index]}`);
        unsafe += ` We rewrote the pin to ${entry.args[pin.index]}, a release we checked (later ones work too); restart the client so it installs it, then remove the deny rule.`;
      } else if (pin && pin.kind === 'pkg') {
        unsafe += ` Install one exact release, for example: uvx --from "${pin.name}==${exact}" <command>.`;
      } else if (pin && pin.kind === 'docker') {
        unsafe += verdict.own && mv0.ranges_from ? ` Change the image tag to one exact release (x.y.z), ${mv0.ranges_from} or later.` : ` Change the image tag to ${pinTarget(rule, 'oci', mv.version)} or later.`;
      } else {
        unsafe += ` Check it with the program's --version, or run it through ${(rule.ids?.npm || [])[0] ? 'npx' : 'uvx'} with a pinned version.`;
      }
    }
  }
  // A checked pin and no floor here: an unpinned or @latest launch runs whatever the
  // registry calls latest today, which can be a prerelease. Say which release we checked.
  if (!unsafe && applied && launch.kind === 'runner' && rule.pin?.[launchEco] && !(rule.min_version && floorApplies(rule.min_version, launchEco))) {
    const names = new Set((rule.ids?.[launchEco] || []).map(x => normPkg(x.name)));
    const p = launch.pkgs.find(x => names.has(normPkg(x.name)));
    if (p && (!p.spec || p.spec === 'latest')) {
      const want = `${p.raw}${launchEco === 'npm' ? '@' : '=='}${rule.pin[launchEco]}`;
      ctx.warnings.push(`${p.raw}${p.spec ? '@' + p.spec : ''} runs whatever the registry calls latest today, which can be a prerelease or an old cached copy. We checked ${want}; pin it (or a later stable release) to run a known release.`);
    }
  }
  // keep_flag: releases from dropped_in on stop on the flag. Keep it only when the pin
  // proves an older release runs; the floor guarantees the other switch works either way.
  // add_below: those older releases also need it (they read settings that can undo the
  // config file), so an exact pin below dropped_in gets the flag added.
  const kfa = actions.find(a => a.type === 'keep_flag' && a.dropped_in && fits(a));
  if (kfa && applied && transport !== 'http' && transport !== 'proxy') {
    const pin = versionPin(entry, transport, rule.min_version?.package || '', ctx.image, launch);
    const r0 = serverRegion(entry, rule, ctx);
    const i = entry.args.findIndex((a, j) => j >= r0 && a === kfa.flag);
    if (pin && !exactBelow(pin, kfa.dropped_in)) {
      if (i >= 0 && ctx.keepFlag) {
        entry.args.splice(i, 1);
        ctx.changes.push(`Removed ${kfa.flag}`);
        ctx.warnings.push(`${rule.name} ${kfa.dropped_in} and later stop on ${kfa.flag}, and this pin can install one of them. The config file's read-only setting does the same job.`);
      }
    } else if (pin && kfa.add_below && i < 0 && !unsafe) {
      entry.args.splice(r0, 0, kfa.flag);
      ctx.changes.push(`Added ${kfa.flag}`);
      if (kfa.below_note) ctx.warnings.push(kfa.below_note);
    }
  }
  const hasReadMode = actions.length > 0;
  if (ctx.unknownReason) {
    result.status = 'unknown'; result.reason = 'config';
    ctx.warnings.unshift(ctx.unknownReason);
  } else if (unsafe) {
    result.status = 'unsafe-version';
    ctx.warnings.unshift(unsafe);
  } else if (hasReadMode && applied === 0) {
    result.status = 'no-readonly';
    const how = transport === 'proxy' ? 'through mcp-remote' : transport === 'http' ? 'as a remote URL' : `the ${transport} way you run it`;
    ctx.warnings.push(`We know a read-only setting for ${rule.name}, but not for running it ${how}. ${rule.readonly_summary || ''}`.trim());
  } else if (hasReadMode) {
    result.status = ctx.changes.length ? 'locked' : 'already';
  } else if (rule.default_class === 'read' && ['by-design', 'default'].includes(rule.readonly_mode)) {
    result.status = 'readonly';
    ctx.warnings.push(`Matched by name only. ${rule.name} is documented as read-only, but a fork or another server with the same name might not be. So Codex still prompts and Claude Code asks.`);
  } else {
    result.status = 'no-readonly';
    ctx.warnings.push(`No known read-only switch for ${rule.name}. ${rule.readonly_summary || ''}`.trim());
  }
  // The gate: "applied" only when the edited entry is exactly a shape we know.
  if (flagApplied(result.status)) {
    const why = vetEntry(entry, rule);
    if (why) {
      result.status = 'unknown'; result.reason = 'shape'; result.vet = why;
      ctx.changes.length = 0; ctx.already.length = 0; ctx.files.length = 0;
      ctx.warnings.length = 0;
      ctx.warnings.push(`We only mark a server as locked when we recognise every part of how it starts. Here ${why}. We changed nothing and added it to the deny list. Remove that part (or check it yourself) and paste again.`);
      return { entry: original, result };
    }
    const legacy = (rule.vet?.legacy_flags || []).filter(f => argsOf(entry).some(a => flagOf(a, go)?.name === f));
    if (legacy.length) ctx.warnings.push(`${legacy.join(', ')} ${legacy.length > 1 ? 'are' : 'is'} from older ${rule.name} releases. Newer releases accept only --config, --config-dir and --version, and stop on anything else. Move ${legacy.length > 1 ? 'them' : 'it'} into the TOML file if your version complains.`);
  }
  if (rule.credential) ctx.warnings.push('Credential: ' + rule.credential);
  return { entry, result };
}


// ---------- Codex config.toml ----------
const TOML_BARE = /^[A-Za-z0-9_-]+$/;
// TOML basic strings: JSON escapes are valid TOML, but DEL (U+007F) must be escaped too.
const tstr = x => JSON.stringify(String(x).toWellFormed()).replace(/\u007f/g, '\\u007F');
const tk = k => TOML_BARE.test(k) ? k : tstr(k);
const tv = v => Array.isArray(v) ? `[${v.map(tstr).join(', ')}]` : tstr(v);
// ${VAR}, ${env:VAR}, ${VAR:-default} as the whole value
const FULL_REF = /^\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}$/;
const ANY_REF = /\$\{[^}]+\}/;

/** Codex config.toml for the given servers (developers.openai.com/codex/mcp).
 *  opts.modes: {name: 'writes'|'prompt'}; opts.disable: Set of names to write enabled = false. */
export function toCodexToml(servers, opts = {}) {
  const modes = opts.modes || {};
  const disable = opts.disable || new Set();
  const date = opts.date || new Date().toISOString().slice(0, 10);
  const out = [`# Generated by redpresets.dev on ${date}. Unverified preset. Also use a read-only credential. Not a security guarantee.`,
    '# ~/.codex/config.toml or .codex/config.toml (trusted projects)',
    '# "writes" asks before tools not marked read-only; "prompt" asks before every tool.', ''];
  for (const [name, e] of Object.entries(servers)) {
    if (!isObj(e) || !SERVER_KEYS.some(k => k in e)) { out.push(`# Skipped "${name}": not a valid server entry.`, ''); continue; }
    const strs = o => !isObj(o) || Object.values(o).every(v => typeof v === 'string');
    if (('command' in e && typeof e.command !== 'string') || URL_KEYS.some(k => k in e && typeof e[k] !== 'string') ||
        (Array.isArray(e.args) && e.args.some(a => typeof a !== 'string')) || ('args' in e && !Array.isArray(e.args)) || !strs(e.env) || !strs(e.headers)) {
      out.push(`# Skipped "${name}": every value must be a string.`, ''); continue;
    }
    const base = `mcp_servers.${tk(name)}`;
    const head = [], notes = [];
    const url = e.url || e.serverUrl || e.httpUrl;
    const headers = Object.assign(Object.create(null), ...(isObj(e.headers) ? Object.entries(e.headers).map(([k, v]) => ({ [k]: v })) : []));
    const envHeaders = Object.create(null);
    if (url) {
      if (ANY_REF.test(url)) notes.push(`# Codex does not expand \${…} in url: replace it with the real address.`);
      if (String(e.type).toLowerCase() === 'sse') notes.push('# Codex connects over streamable HTTP; an SSE-only server may not work.');
      head.push(`url = ${tv(url)}`);
      const auth = Object.keys(headers).find(k => k.toLowerCase() === 'authorization');
      const m = auth && String(headers[auth]).match(/^Bearer\s+\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}$/i);
      if (m) { head.push(`bearer_token_env_var = ${tv(m[1])}`); delete headers[auth]; }
      for (const [k, v] of Object.entries(headers)) {
        const r = String(v).match(FULL_REF);
        if (r) { envHeaders[k] = r[1]; delete headers[k]; }
        else if (ANY_REF.test(String(v))) notes.push(`# Header ${k} mixes text and \${…}; Codex sends it literally. Edit it below.`);
      }
    } else {
      head.push(`command = ${tv(e.command)}`);
      if (Array.isArray(e.args) && e.args.length) head.push(`args = ${tv(e.args)}`);
      if (Array.isArray(e.args) && e.args.some(a => ANY_REF.test(String(a)))) notes.push('# Codex does not expand ${…} inside args: replace those values.');
      if (typeof e.cwd === 'string') head.push(`cwd = ${tv(e.cwd)}`);
    }
    // ${VAR} placeholders are forwarded from Codex's environment via env_vars
    // instead of being written as literal strings.
    const literal = Object.create(null), forward = [];
    for (const [k, v] of Object.entries(url || !isObj(e.env) ? {} : e.env)) {
      const m = String(v).match(FULL_REF);
      if (!m) {
        literal[k] = v;
        if (ANY_REF.test(String(v))) notes.push(`# ${k} mixes text and \${…}; Codex sets it literally. Edit it below.`);
        continue;
      }
      forward.push(k);
      if (m[1] !== k) notes.push(`# export ${k} (your mcp.json read it from \${${m[1]}})`);
      if (m[2] !== undefined) notes.push(`# ${k}: the default "${m[2]}" from mcp.json is not applied by Codex`);
    }
    if (forward.length) head.push(`env_vars = ${tv(forward)}`);
    if (e.disabled === true || disable.has(name)) head.push('enabled = false');
    head.push(`default_tools_approval_mode = "${modes[name] || 'writes'}"`);
    out.push(`[${base}]`, ...notes, ...head);
    if (Object.keys(literal).length) {
      out.push('', `[${base}.env]`);
      for (const [k, v] of Object.entries(literal)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    if (url && Object.keys(headers).length) {
      out.push('', `[${base}.http_headers]`);
      for (const [k, v] of Object.entries(headers)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    if (url && Object.keys(envHeaders).length) {
      out.push('', `[${base}.env_http_headers]`);
      for (const [k, v] of Object.entries(envHeaders)) out.push(`${tk(k)} = ${tv(v)}`);
    }
    out.push('');
  }
  return out.join('\n');
}

// ---------- Claude Code permissions ----------
/** The permission-rule prefix for a server (code.claude.com/docs/en/permissions#mcp):
 *  characters other than letters, digits, _ and - become _; names with __ or a trailing _
 *  need the explicit wildcard form. */
export function claudeRule(name) {
  const s = String(name).replace(/[^A-Za-z0-9_-]/g, '_');
  return s.includes('__') || s.endsWith('_') ? `mcp__${s}__*` : `mcp__${s}`;
}

export const NEEDS_GUARD = ['no-readonly', 'unknown', 'unsafe-version', 'deprecated', 'invalid'];

/** Claude Code .claude/settings.json: deny servers we could not lock; ask before
 *  servers that are read-only only by their documentation (matched by name). */
export function claudeDeny(results) {
  const deny = [...new Set(results.filter(r => NEEDS_GUARD.includes(r.status)).map(r => claudeRule(r.name)))];
  const ask = [...new Set(results.filter(r => r.status === 'readonly').map(r => claudeRule(r.name)))].filter(x => !deny.includes(x));
  return ask.length ? { permissions: { deny, ask } } : { permissions: { deny } };
}

/** Server names that collapse to the same Claude rule (e.g. "my.db" and "my_db"). */
export function ruleCollisions(names) {
  const by = new Map();
  for (const n of names) { const r = claudeRule(n); if (by.has(r)) by.get(r).push(n); else by.set(r, [n]); }
  return [...by.values()].filter(v => v.length > 1);
}

/** Set the value at `path` in `out`, copying each object on the way once (tracked in
 *  `copied`), so many maps under one parent cost one copy, not one each. Keys are set with
 *  define semantics, so a "__proto__" key stays a plain key. */
function withAt(out, path, val, copied) {
  if (!path.length) return val;
  const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
  if (!copied.has(out)) { out = { ...out }; copied.add(out); }
  let node = out;
  for (let i = 0; i < path.length - 1; i++) {
    let child = node[path[i]];
    if (!copied.has(child)) { child = { ...child }; copied.add(child); put(node, path[i], child); }
    node = child;
  }
  put(node, path[path.length - 1], val);
  return out;
}

/** Lock down a whole pasted config. Every server map in the file is processed:
 *  mcpServers, servers and each projects[path].mcpServers (~/.claude.json). */
/** Drop repeated files (same path and content), keeping the first. */
function uniqueFiles(files) {
  const seen = new Set();
  return files.filter(f => { const k = JSON.stringify([f.path, f.content]); return seen.has(k) ? false : (seen.add(k), true); });
}

export function lockdown(text, rules, opts = {}) {
  const { root, maps, key, duplicates } = parseConfig(text);
  const results = [];
  const all = [];           // [uniqueName, lockedEntry, originalEntry]
  const used = new Set();
  let output = root, original = root;
  const copied = new WeakSet();
  for (const m of maps) {
    const locked = [];
    for (const [name, entry] of Object.entries(m.servers)) {
      // "disabled": true is not honoured by every client (Claude Code may still start it),
      // so disabled servers are locked like any other. The key itself is kept.
      const { entry: out, result } = lockServer(name, entry, rules, { format: m.format || key, client: opts.client });
      if (maps.length > 1) result.scope = m.label;
      const w = result.ctx.warnings;
      if (isObj(entry) && entry.disabled === true) w.push('Marked "disabled", but Claude Code may still start it (it does not reliably honour that key), so we locked it like any other server. To really turn it off in Claude Code, list it in disabledMcpjsonServers in .claude/settings.json.');
      if (m.duplicates.includes(name)) w.unshift(`"${name}" appears more than once. JSON keeps only the last copy, so the others are silently ignored. Delete the extras.`);
      if (m.format === 'mcpServers' && isObj(entry) && result.transport === 'http' && !entry.type && entry.url) {
        w.push('Claude Code needs "type": "http" on URL servers (Cursor does not). Add it if this file is for Claude Code.');
      }
      if (isObj(entry)) for (const [k, v] of Object.entries(isObj(entry.env) ? entry.env : {})) {
        if (typeof v === 'string' && /PROFILE|ROLE|USER|ACCOUNT|IDENTITY|PRINCIPAL/i.test(k) && !/:\/\//.test(v) && /(^|[^a-z])(admin|administrator|root|owner|superuser|poweruser|full-?access)([^a-z]|$)/i.test(v) && !/\$\{/.test(v)) {
          w.push(`Credential check: ${k}=${v.slice(0, 40)} looks like an admin credential. Point this server at a read-only role or token instead.`);
        }
      }
      if (/[^A-Za-z0-9_-]/.test(name)) w.push(`Claude Code server names should use only letters, digits, - and _. Rules for it use ${claudeRule(name)}.`);
      let uniq = name;
      for (let n = 2; used.has(uniq); n++) uniq = `${name}-${n}`;
      if (uniq !== name) w.push(`"${name}" is also in another list in this file, so the Codex TOML calls this one "${uniq}".`);
      used.add(uniq);
      locked.push([name, out]);
      all.push([uniq, out, entry]);
      results.push(result);
    }
    const lockedServers = Object.fromEntries(locked);
    output = withAt(output, m.path, lockedServers, copied);
  }
  for (const group of ruleCollisions([...new Set(results.map(r => r.name))])) {
    for (const r of results.filter(x => group.includes(x.name))) {
      r.ctx.warnings.push(`Claude Code treats ${group.map(g => `"${g}"`).join(' and ')} as the same server (${claudeRule(r.name)}), so a deny rule for one also blocks the other. Rename one.`);
    }
  }
  const counts = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
  const uniqOf = (r, i) => all[i][0];
  const modes = Object.fromEntries(results.map((r, i) => [uniqOf(r, i), flagApplied(r.status) ? 'writes' : 'prompt']));
  const disable = new Set(results.map((r, i) => r.status === 'deprecated' ? uniqOf(r, i) : null).filter(Boolean));
  const tomlServers = Object.fromEntries(all.map(([n, e]) => [n, e]));
  return {
    output, outputText: JSON.stringify(output, null, 2) + '\n', results, counts, duplicates,
    original, originalServers: Object.fromEntries(all.map(([n, , e]) => [n, e])),
    scopes: maps.map(m => m.label),
    codexToml: toCodexToml(tomlServers, { modes, disable, date: opts.date }),
    claudeSettings: claudeDeny(results),
    // one copy of each file: every kubernetes-mcp-server entry points at the same TOML
    files: uniqueFiles(results.flatMap(r => r.ctx.files))
  };
}

/** Rule ids from a tool's verified identity: {npm:[{name,bins}], pypi:[…], oci:[ref], exe:[cmd], urls, argv}. */
export function idsOf(ld) {
  const forms = ld.identity?.forms || [];
  const of = type => forms.filter(f => f.type === type);
  const ids = { ...(ld.ids || {}) };
  ids.npm = of('npm').map(f => ({ name: f.name, bins: f.bins || [] }));
  ids.pypi = of('pypi').map(f => ({ name: f.name, bins: f.bins || [] }));
  ids.oci = of('oci').map(f => f.name);
  ids.exe = of('exe').map(f => f.name);
  return ids;
}

/** Build the rule list from directory tool records. */
export function rulesFromTools(tools) {
  return tools.filter(t => t.lockdown).map(t => ({
    slug: t.slug, name: t.name, status: t.status, superseded_by: t.superseded_by,
    default_class: t.labels.default_class, flags: t.labels.flags,
    readonly_mode: t.readonly.mode, readonly_summary: t.readonly.summary.replace(/`/g, ''),
    credential: t.credential_layer.replace(/`/g, ''),
    priority: t.lockdown.priority, ids: idsOf(t.lockdown), actions: t.lockdown.actions, min_version: t.lockdown.min_version || null, pin: t.lockdown.pin || null,
    subcommands: t.lockdown.subcommands || [], subcommand_required: !!t.lockdown.subcommand_required, value_flags: t.lockdown.value_flags || [],
    flag_style: t.lockdown.flag_style || 'posix', refuse_args: t.lockdown.refuse_args || [],
    vet: t.lockdown.vet || {}
  }));
}
