// Tiny HTML helpers. No template engine.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Escape, then turn `code` spans into <code>. Data files use backticks for flags and env vars. */
// Short code spans (flags, env vars) never break mid-token on mobile.
export const md = s => esc(s).replace(/`([^`]+)`/g, (_, c) => `<code${c.length <= 28 && !/\s/.test(c) ? ' class="nw"' : ''}>${c}</code>`);
export const plain = s => String(s ?? '').replace(/`/g, '');
export const join = (xs, f) => xs.map(f).join('');
export const ext = (url, label, cls = '') => `<a href="${esc(url)}" rel="noopener nofollow" target="_blank"${cls ? ` class="${cls}"` : ''}>${label}</a>`;
export const fmtDate = d => {
  if (!d) return '—';
  const x = new Date(d.length === 10 ? d + 'T12:00:00Z' : d);
  return isNaN(x) ? esc(d) : x.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
};
export const num = n => n == null ? '—' : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n);
