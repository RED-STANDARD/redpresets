// Red Presets lockdown engine. Pure functions, no dependencies.
// Runs in the browser (lockdown page), in Node (build presets) and in tests.
// Nothing here makes network requests.

export const MAX_INPUT = 2_000_000; // characters; larger pastes are rejected with a clear message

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
      i = end + 2; out += ' '; continue;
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
const looksLikeServer = v => isObj(v) && SERVER_KEYS.some(k => k in v);

/** Parse an MCP config. Supports {mcpServers:{}} (Claude Code, Cursor, Claude Desktop),
 *  {servers:{}} (VS Code) and a bare map of servers. */
export function parseConfig(text) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('Paste an mcp.json first.');
  if (text.length > MAX_INPUT) throw new Error(`That config is ${(text.length / 1e6).toFixed(1)} MB. The limit is ${MAX_INPUT / 1e6} MB. Paste just the MCP servers.`);
  const src = text.replace(/^\uFEFF/, '');
  let root, stripped;
  try { stripped = stripJsonc(src); root = JSON.parse(stripped); }
  catch (e) {
    if (/^\s*\[\s*mcp_servers\b/m.test(src) || /^\s*[A-Za-z0-9_]+\s*=\s*\S/m.test(src) && !/^\s*[{[]/.test(src)) {
      throw new Error('That looks like TOML (Codex config.toml). Paste a JSON mcp.json instead; we write the Codex TOML for you.');
    }
    throw new Error('That is not valid JSON: ' + e.message);
  }
  if (!isObj(root)) throw new Error('Expected a JSON object like {"mcpServers": {…}}.');
  let key = null;
  if ('mcpServers' in root) key = 'mcpServers';
  else if ('servers' in root) key = 'servers';
  if (key && !isObj(root[key])) throw new Error(`"${key}" must be an object that maps server names to configs.`);
  const servers = key ? root[key] : root;
  if (!key) {
    if (isObj(root.projects) && Object.values(root.projects).some(p => isObj(p?.mcpServers))) {
      throw new Error('This looks like ~/.claude.json. Paste just one "mcpServers" object from it (top level or under a project).');
    }
    const vals = Object.values(servers);
    if (!vals.length || !vals.every(looksLikeServer)) throw new Error('No "mcpServers" or "servers" object found.');
  }
  if (!Object.keys(servers).length) throw new Error(`"${key}" is empty, so there are no servers to lock down.`);
  const prefix = key ? [key] : [];
  const duplicates = findDuplicateKeys(stripped)
    .filter(d => d.path.length === prefix.length && d.path.every((p, i) => p === prefix[i]))
    .map(d => d.key);
  return { root, key, servers, duplicates: [...new Set(duplicates)] };
}

const HTTP_TYPES = new Set(['http', 'streamable-http', 'streamablehttp', 'sse', 'ws']);

/** Bump when the engine or the rules.json shape changes. The UI refuses to run
 *  if rules.json was built for a different engine (stale cache after a deploy). */
export const ENGINE_VERSION = 5;

function basename(p) { return String(p).split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, ''); }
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
  return m ? { name: m[1].toLowerCase(), op: m[3] || '', spec: m[4] || '' } : null;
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
  const url = entry.url || entry.serverUrl || entry.httpUrl;
  if (url || HTTP_TYPES.has(type)) return { kind: 'http', url: typeof url === 'string' ? url : '' };
  if (typeof entry.command !== 'string' || !entry.command.trim()) return { kind: 'invalid' };
  const raw = entry.command.trim();
  const args = argsOf(entry);
  // A command string with spaces is how some clients pass a whole command line.
  if (/\s/.test(raw) && (!/[\\/]/.test(raw.split(/\s/)[0]) || /\s(-|&&|\||;|\$)/.test(raw))) return { kind: 'wrapped', why: 'a whole command line in "command"' };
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

/** `host/path` of a URL, lowercased host, no scheme, port, user, query or fragment. */
function hostPath(u) {
  const m = String(u).trim().match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/?#:]*)(?::\d+)?([^?#]*)/i);
  return m ? m[1].toLowerCase() + (m[2] || '/') : '';
}
const imageRepo = img => String(img).toLowerCase().replace(/@sha256:.*$/, '').replace(/:[^/:]*$/, '').replace(/^(docker\.io|index\.docker\.io|registry-1\.docker\.io)\//, '').replace(/^library\//, '');

const reCache = new Map();
const re = p => { let r = reCache.get(p); if (!r) { r = new RegExp(p, 'i'); reCache.set(p, r); } return r; };

/** Does rule `r` claim this launch? Only whole tokens: a package name, an executable
 *  basename, an image repo, a URL host+path, or a fixed argv prefix. */
function claims(r, l, entry) {
  const ids = r.ids || {};
  const pk = new Set((ids.packages || []).map(normPkg));
  const bins = new Set((ids.bins || []).map(s => s.toLowerCase()));
  if (ids.argv && isObj(entry) && typeof entry.command === 'string') {
    const t = [basename(entry.command), ...argsOf(entry)];
    if (ids.argv.some(seq => seq.every((w, i) => t[i] === w))) return true;
  }
  switch (l.kind) {
    case 'http': case 'proxy': { const hp = hostPath(l.url); return !!hp && (ids.urls || []).some(p => re(p).test(hp)); }
    case 'container': { const repo = imageRepo(argsOf(entry)[l.image]); return (ids.images || []).some(i => repo === i || repo.endsWith('/' + i)); }
    case 'runner': return l.pkgs.some(p => pk.has(normPkg(p.name))) || (l.pkgs.some(p => p.fromOpt) && bins.has(l.exeName));
    case 'direct': return bins.has(l.exeName);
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

/** Parse the -e/--env options between `run` and the image: [{i, len, key, value}] */
function dockerEnvOpts(args, img, from = 1) {
  const out = [];
  for (let i = from; i < img; i++) {
    const a = String(args[i]);
    let val = null, len = 1;
    if (a === '-e' || a === '--env') { val = String(args[i + 1] ?? ''); len = 2; }
    else if (a.startsWith('--env=')) val = a.slice(6);
    else if (/^-e[^-]/.test(a)) val = a.slice(2);
    else if (DOCKER_VALUED.has(a.split('=')[0]) && !a.includes('=')) { i++; continue; }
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
  const removeFlag = (name, withValue, label = 'Removed') => {
    const r0 = region();
    for (let i = args.length - 1; i >= r0; i--) {
      if (!is(args[i], name)) continue;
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
    case 'remove_args': {
      for (const name of action.args) removeFlag(name, action.with_value);
      break;
    }
    case 'set_env': {
      entry.env = { ...(isObj(entry.env) ? entry.env : {}) };
      for (const [k, v] of Object.entries(action.env)) {
        if (entry.env[k] === v) ctx.already.push(`${k}=${v} already set`);
        else { ctx.changes.push(entry.env[k] !== undefined ? `Changed ${k}=${entry.env[k]} → ${v}` : `Set ${k}=${v}`); entry.env[k] = v; }
        if (t === 'docker') {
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
        if (isObj(entry.env) && Object.hasOwn(entry.env, k)) { ctx.changes.push(`Removed env ${k}`); const e = { ...entry.env }; delete e[k]; entry.env = e; }
        if (t === 'docker') {
          for (const o of dockerEnvOpts(args, ctx.image, ctx.launch.run + 1).filter(o => o.key === k).reverse()) {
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
      const existing = Object.keys(entry.headers).find(h => h.toLowerCase() === action.header.toLowerCase());
      if (existing && String(entry.headers[existing]).toLowerCase() === String(action.value).toLowerCase()) ctx.already.push(`${action.header} already set`);
      else {
        if (existing && existing !== action.header) delete entry.headers[existing];
        entry.headers[action.header] = action.value;
        ctx.changes.push(existing ? `Changed header ${existing}: ${action.value}` : `Added header ${action.header}: ${action.value}`);
      }
      break;
    }
    case 'toml_config': {
      const r0 = region();
      if (args.some((a, j) => j >= r0 && is(a, action.flag))) {
        // We can't see the user's TOML, so we can't say it is read-only.
        ctx.unknownReason = `Already uses its own ${action.flag} file, which we can't see. Make sure it contains:\n${action.snippet}`;
        break;
      }
      const dir = ctx.format === 'servers' || ctx.client === 'cursor' ? '${workspaceFolder}/' : TOML_DIR_PLACEHOLDER;
      const p = dir + action.file;
      if (t === 'docker') {
        // The file lives on the host: mount it read-only and point the server at the container path.
        const inner = CONTAINER_CONFIG_DIR + action.file;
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
  if (Array.isArray(entry.args) && entry.args.some(a => typeof a !== 'string')) return '"args" has non-string items. Quote every argument. We left this entry unchanged.';
  if ('env' in entry && !isObj(entry.env)) return '"env" must be an object. We left this entry unchanged.';
  if ('headers' in entry && !isObj(entry.headers)) return '"headers" must be an object. We left this entry unchanged.';
  return null;
}

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Find the installed version spec for a package: npm/pypi `pkg@x`, `pkg==x`, docker `…/pkg:tag`. */
function versionPin(entry, transport, pkg, image) {
  const args = Array.isArray(entry.args) ? entry.args.map(String) : [];
  if (transport === 'docker') {
    const img = args[image] || '';
    const m = img.match(new RegExp(`(^|/)${escRe(pkg)}(?::([^@\\s]+))?(@sha256:\\S+)?$`, 'i'));
    if (!m) return null;
    return { index: image, kind: 'docker', spec: m[2] || '', digest: !!m[3] };
  }
  for (let i = 0; i < args.length; i++) {
    const m = args[i].match(new RegExp(`^((?:@[^/\\s]+/)?${escRe(pkg)})(?:(@|==)(.+))?$`, 'i'));
    if (m) return { index: i, kind: 'pkg', name: m[1], op: m[2] || '', spec: m[3] || '' };
  }
  return null;
}

/** Decide whether a version spec is safe. Returns {ok, why}. */
function versionVerdict(pin, min) {
  if (!pin) return { ok: false, why: 'We could not find which version you run.' };
  const s = pin.spec;
  if (pin.kind === 'docker') {
    if (pin.digest) return { ok: false, why: 'Pinned by digest, so we cannot tell the version.' };
    if (!s || s === 'latest') return { ok: 'pull', why: '' };
  } else {
    if (!s) return { ok: false, why: 'No version pinned. npx/uvx can run an old copy from node_modules or a cache.' };
    if (s === 'latest') return { ok: true, why: '' };
  }
  const range = s.match(/^(\^|~|>=)\s*(.+)$/);
  const v = parseVer(range ? range[2] : s);
  if (!v) return { ok: false, why: `"${s}" is not a version we can compare.` };
  if (v.pre) return { ok: false, why: `${s} is a prerelease.` };
  const base = (range ? range[2] : s).replace(/^v/, '');
  if (cmpVersion(base, min) < 0) return { ok: false, why: `Pinned to ${base}${range ? ' (or a later version in that range)' : ''}.` };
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
  if (launch.kind === 'wrapped') {
    return unknown(launch.reason || 'shell', `Started through ${launch.why}. Flags we add would land on the wrapper, not the server, and the wrapper can set its own variables, so we can't verify or lock it. We changed nothing. Run the server directly (command + args) and paste again.`);
  }
  if (launch.kind === 'unknown') {
    return unknown(launch.reason, `We can't lock this: ${launch.why}. We changed nothing.${launch.reason === 'docker' ? ' Use a plain `docker run` with --flag=value forms for options and paste again.' : ' Paste the plain command that starts the server.'}`);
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
  if (transport === 'docker') ctx.image = launch.image;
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
  if (rule.min_version && applied && transport !== 'http' && transport !== 'proxy') {
    const mv = rule.min_version;
    const pin = versionPin(entry, transport, mv.package, ctx.image);
    const verdict = versionVerdict(pin, mv.version);
    if (verdict.ok === 'pull') {
      if (!entry.args.slice(launch.run + 1, ctx.image).some(a => /^--pull(=|$)/.test(a))) {
        entry.args.splice(ctx.image, 0, '--pull=always'); ctx.image++;
        ctx.changes.push('Added --pull=always (an untagged image can be an old local copy)');
      }
      ctx.warnings.push(`Needs ${mv.version} or later: ${mv.reason}`);
    } else if (!verdict.ok) {
      unsafe = `${verdict.why} ${mv.reason} Until you run ${mv.version} or later, the read-only switch is not enforced, so we deny this server.`;
      if (pin && pin.kind === 'pkg') {
        const before = entry.args[pin.index];
        entry.args[pin.index] = `${pin.name}@^${mv.version}`;
        ctx.changes.push(`Changed ${before} → ${entry.args[pin.index]}`);
        unsafe += ` We rewrote the pin to ${entry.args[pin.index]}; restart the client so it installs it, then remove the deny rule.`;
      } else if (pin && pin.kind === 'docker') {
        unsafe += ` Change the image tag to ${mv.version} or later.`;
      }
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
    const base = `mcp_servers.${tk(name)}`;
    const head = [], notes = [];
    const url = e.url || e.serverUrl || e.httpUrl;
    const headers = { ...(isObj(e.headers) ? e.headers : {}) };
    const envHeaders = {};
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
    const literal = {}, forward = [];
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
  for (const n of names) { const r = claudeRule(n); by.set(r, [...(by.get(r) || []), n]); }
  return [...by.values()].filter(v => v.length > 1);
}

/** Lock down a whole pasted config. */
export function lockdown(text, rules, opts = {}) {
  const { root, key, servers, duplicates } = parseConfig(text);
  const locked = [];
  const results = [];
  for (const [name, entry] of Object.entries(servers)) {
    // "disabled": true is not honoured by every client (Claude Code may still start it),
    // so disabled servers are locked like any other. The key itself is kept.
    const { entry: out, result } = lockServer(name, entry, rules, { format: key, client: opts.client });
    const w = result.ctx.warnings;
    if (isObj(entry) && entry.disabled === true) w.push('Marked "disabled", but Claude Code may still start it (it does not reliably honour that key), so we locked it like any other server. To really turn it off in Claude Code, list it in disabledMcpjsonServers in .claude/settings.json.');
    if (duplicates.includes(name)) w.unshift(`"${name}" appears more than once. JSON keeps only the last copy, so the others are silently ignored. Delete the extras.`);
    if (key === 'mcpServers' && isObj(entry) && result.transport === 'http' && !entry.type && entry.url) {
      w.push('Claude Code needs "type": "http" on URL servers (Cursor does not). Add it if this file is for Claude Code.');
    }
    if (isObj(entry)) for (const [k, v] of Object.entries(isObj(entry.env) ? entry.env : {})) {
      if (typeof v === 'string' && /PROFILE|ROLE|USER|ACCOUNT|IDENTITY|PRINCIPAL/i.test(k) && !/:\/\//.test(v) && /(^|[^a-z])(admin|administrator|root|owner|superuser|poweruser|full-?access)([^a-z]|$)/i.test(v) && !/\$\{/.test(v)) {
        w.push(`Credential check: ${k}=${v.slice(0, 40)} looks like an admin credential. Point this server at a read-only role or token instead.`);
      }
    }
    if (/[^A-Za-z0-9_-]/.test(name)) w.push(`Claude Code server names should use only letters, digits, - and _. Rules for it use ${claudeRule(name)}.`);
    // Object.fromEntries uses define semantics, so a "__proto__" server name stays a plain key.
    locked.push([name, out]);
    results.push(result);
  }
  for (const group of ruleCollisions(results.map(r => r.name))) {
    for (const r of results.filter(x => group.includes(x.name))) {
      r.ctx.warnings.push(`Claude Code treats ${group.map(g => `"${g}"`).join(' and ')} as the same server (${claudeRule(r.name)}), so a deny rule for one also blocks the other. Rename one.`);
    }
  }
  const lockedServers = Object.fromEntries(locked);
  const output = key ? { ...root, [key]: lockedServers } : lockedServers;
  const counts = results.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
  const modes = Object.fromEntries(results.map(r => [r.name, flagApplied(r.status) ? 'writes' : 'prompt']));
  const disable = new Set(results.filter(r => r.status === 'deprecated').map(r => r.name));
  return {
    output, outputText: JSON.stringify(output, null, 2) + '\n', results, counts, duplicates,
    original: key ? { ...root, [key]: servers } : servers, originalServers: servers,
    codexToml: toCodexToml(lockedServers, { modes, disable, date: opts.date }),
    claudeSettings: claudeDeny(results),
    files: results.flatMap(r => r.ctx.files)
  };
}

/** Build the rule list from directory tool records. */
export function rulesFromTools(tools) {
  return tools.filter(t => t.lockdown).map(t => ({
    slug: t.slug, name: t.name, status: t.status, superseded_by: t.superseded_by,
    default_class: t.labels.default_class, flags: t.labels.flags,
    readonly_mode: t.readonly.mode, readonly_summary: t.readonly.summary.replace(/`/g, ''),
    credential: t.credential_layer.replace(/`/g, ''),
    priority: t.lockdown.priority, ids: t.lockdown.ids, actions: t.lockdown.actions, min_version: t.lockdown.min_version || null,
    subcommands: t.lockdown.subcommands || [], value_flags: t.lockdown.value_flags || [],
    flag_style: t.lockdown.flag_style || 'posix', refuse_args: t.lockdown.refuse_args || []
  }));
}
