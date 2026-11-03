// Tiny JSON/TOML highlighter with a diff mode. Pure ESM, shared by the build (tool
// pages) and the browser (lock-down output). Output is escaped HTML.
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** JSON.stringify, but short arrays of primitives stay on one line. */
export function formatJson(value, width = 80) {
  const walk = (v, ind) => {
    if (Array.isArray(v)) {
      if (!v.length) return '[]';
      if (v.every(x => x === null || typeof x !== 'object')) {
        const one = '[' + v.map(x => JSON.stringify(x)).join(', ') + ']';
        if (ind.length + one.length <= width) return one;
        // pack items into lines that fit, like a fill-mode formatter
        const rows = []; let row = '';
        for (const x of v.map(y => JSON.stringify(y))) {
          if (row && ind.length + 2 + row.length + x.length + 2 > width) { rows.push(row); row = ''; }
          row += (row ? ' ' : '') + x + ',';
        }
        rows.push(row.slice(0, -1));
        return '[\n' + rows.map(r => ind + '  ' + r).join('\n') + '\n' + ind + ']';
      }
      return '[\n' + v.map(x => ind + '  ' + walk(x, ind + '  ')).join(',\n') + '\n' + ind + ']';
    }
    if (v && typeof v === 'object') {
      const keys = Object.keys(v);
      if (!keys.length) return '{}';
      return '{\n' + keys.map(k => `${ind}  ${JSON.stringify(k)}: ${walk(v[k], ind + '  ')}`).join(',\n') + '\n' + ind + '}';
    }
    return JSON.stringify(v);
  };
  return walk(value, '');
}

// strings, comments, toml table headers, toml keys, json keys, literals
const TOKEN = /("(?:[^"\\\n]|\\.)*")(\s*:)?|(\/\/.*$|#.*$)|(^\s*\[\[?[^\]\n]*\]\]?)|(^\s*[A-Za-z0-9_.-]+)(?=\s*=)|(\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)/gm;

function tokens(line) {
  const out = []; let last = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    if (m.index > last) out.push(['', line.slice(last, m.index)]);
    if (m[1]) { out.push([m[2] ? 'k' : 's', m[1]]); if (m[2]) out.push(['', m[2]]); }
    else if (m[3]) out.push(['c', m[3]]);
    else if (m[4]) out.push(['h', m[4]]);
    else if (m[5]) out.push(['k', m[5]]);
    else out.push(['n', m[6]]);
    last = TOKEN.lastIndex;
    if (m[0] === '') TOKEN.lastIndex++;
  }
  if (last < line.length) out.push(['', line.slice(last)]);
  return out;
}

// Line diff (LCS). Lines compare without trailing commas/whitespace so appending an item
// to a JSON array does not mark the previous line as changed.
const norm = l => l.replace(/,?\s*$/, '');
// The LCS table is n*m cells; past this we skip the line-by-line diff for the middle part
// so a huge paste can't freeze the tab (the output itself is still shown in full).
export const DIFF_CELLS = 2_000_000;
export function lineDiff(a, b) {
  let p = 0, q = 0;
  while (p < a.length && p < b.length && norm(a[p]) === norm(b[p])) p++;
  while (q < a.length - p && q < b.length - p && norm(a[a.length - 1 - q]) === norm(b[b.length - 1 - q])) q++;
  const head = b.slice(0, p).map(l => ['=', l]), tail = b.slice(b.length - q).map(l => ['=', l]);
  const am = a.slice(p, a.length - q), bm = b.slice(p, b.length - q);
  if ((am.length + 1) * (bm.length + 1) > DIFF_CELLS) return [...head, ...am.map(l => ['-', l]), ...bm.map(l => ['+', l]), ...tail];
  return [...head, ...lcsDiff(am, bm), ...tail];
}
function lcsDiff(a, b) {
  const n = a.length, m = b.length, A = a.map(norm), B = b.map(norm);
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { ops.push(['=', b[j]]); i++; j++; }
    else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) { ops.push(['+', b[j]]); j++; }
    else { ops.push(['-', a[i]]); i++; }
  }
  // inside each changed run, show removals before additions
  const out = [];
  for (let k = 0; k < ops.length;) {
    if (ops[k][0] === '=') { out.push(ops[k++]); continue; }
    const run = []; while (k < ops.length && ops[k][0] !== '=') run.push(ops[k++]);
    out.push(...run.filter(o => o[0] === '-'), ...run.filter(o => o[0] === '+'));
  }
  return out;
}

const tokenHtml = (line, pool) => tokens(line).map(([t, v]) => {
  const h = t ? `<span class="t${t}">${esc(v)}</span>` : esc(v);
  if (!pool || !t || t === 'c' || t === 'n') return h;
  const n = pool.get(v) || 0;
  if (n) { pool.set(v, n - 1); return h; }
  return `<mark class="new">${h}</mark>`;
}).join('');

/** Highlight `code`. With `base` (the text before our changes) it renders a diff:
 *  added lines get class "ln add" (and, when they replace a removed line, the new tokens
 *  are wrapped in <mark class="new">); removed lines from `base` are rendered as
 *  class "ln del" with a screen-reader "Removed:" prefix. Copy handlers drop .del lines. */
export function highlight(code, { base = null } = {}) {
  const lines = String(code).split('\n');
  const ops = base == null ? lines.map(l => ['=', l]) : lineDiff(String(base).split('\n'), lines);
  // The newline sits inside each block-level line span so lines are not double-spaced and
  // textContent (minus .del lines) is exactly `code`.
  let left = lines.length;
  const out = [];
  for (let k = 0; k < ops.length;) {
    if (ops[k][0] === '=') { left--; out.push(`<span class="ln">${tokenHtml(ops[k][1])}${left ? '\n' : ''}</span>`); k++; continue; }
    const run = []; while (k < ops.length && ops[k][0] !== '=') run.push(ops[k++]);
    const removed = run.filter(o => o[0] === '-');
    let pool = null;
    if (removed.length) { pool = new Map(); for (const [, l] of removed) for (const [t, v] of tokens(l)) if (t && t !== 'c') pool.set(v, (pool.get(v) || 0) + 1); }
    for (const [op, l] of run) {
      if (op === '-') out.push(`<span class="ln del"><span class="sr">Removed: </span>${tokenHtml(l)}\n</span>`);
      else { left--; out.push(`<span class="ln add">${tokenHtml(l, pool)}${left ? '\n' : ''}</span>`); }
    }
  }
  return out.join('');
}

/** Past this many characters (output plus base) the browser takes seconds to lay out the
 *  highlighted spans, so callers show plain text with no diff instead. */
export const PLAIN_CHARS = 200_000;
export const tooBigToHighlight = (code, base = null) => String(code).length + (base == null ? 0 : String(base).length) > PLAIN_CHARS;

/** Text of highlighted HTML minus removed lines (for tests and copy). */
export const stripRemoved = html => html.replace(/<span class="ln del">[\s\S]*?\n<\/span>/g, '');

// Wraps config tokens in engine messages (flags, KEY=value, paths, TOML keys, file names) in
// backticks, so they render as code. Text already inside backticks is left alone.
const CFG_TOKEN = /(\/absolute\/path\/to\/\S*|\$\{workspaceFolder\}\/?[\w./-]*|--[a-z][\w-]*(?:=[^\s,;)]+)?|\b[A-Z][A-Z0-9_]{2,}=[^\s,;)]+|\bread_only(?: = true)?\b|\b[\w-]+\.(?:toml|json)\b)/g;
export function codeTokens(s) {
  return String(s).split(/(`[^`]*`)/).map((part, i) => i % 2 ? part : part.replace(CFG_TOKEN, m => {
    const tail = /[.:]$/.test(m) ? m.slice(-1) : '';
    return '`' + m.slice(0, m.length - tail.length) + '`' + tail;
  })).join('');
}
