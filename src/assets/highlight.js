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

/** Highlight `code`. With `base` (the text before our changes), string/key tokens that are
 *  new are wrapped in <mark class="new">, and their lines get class "add". */
export function highlight(code, { base = null } = {}) {
  const pool = new Map();
  if (base != null) for (const l of String(base).split('\n')) for (const [t, v] of tokens(l)) if (t && t !== 'c') pool.set(v, (pool.get(v) || 0) + 1);
  // The newline sits inside each block-level line span (except the last) so lines are not double-spaced
  // and textContent still copies the exact text.
  const lines = String(code).split('\n');
  return lines.map((line, i) => {
    let added = false;
    const html = tokens(line).map(([t, v]) => {
      let h = t ? `<span class="t${t}">${esc(v)}</span>` : esc(v);
      if (base != null && t && t !== 'c' && t !== 'n') {
        const n = pool.get(v) || 0;
        if (n) pool.set(v, n - 1);
        else { added = true; h = `<mark class="new">${h}</mark>`; }
      }
      return h;
    }).join('');
    return `<span class="ln${added ? ' add' : ''}">${html}${i < lines.length - 1 ? '\n' : ''}</span>`;
  }).join('');
}
