import { esc } from './html.mjs';
import { META_CSP } from './csp.mjs';

const NAV = [
  ['/#tools', 'Tools'],
  ['/incidents/', 'Incidents'],
  ['/deprecated/', 'Deprecated'],
  ['/how-we-label/', 'How we label'],
  ['/lockdown/', 'Lock down my config', 'nav-cta']
];

// "RED" drawn as strokes inside the red block, so the mark never depends on a web font.
export const MARK = `<svg class="mark" viewBox="0 0 52 30" aria-hidden="true" focusable="false"><rect width="52" height="30" rx="6" fill="#d71f28"/><path d="M9 22V8h5.2a3.6 3.6 0 0 1 0 7.2H9M12.8 15.2L18.4 22M30.5 8H23v14h7.5M23 15h6M34 8v14h3a6.6 7 0 0 0 0-14z" fill="none" stroke="#fff" stroke-width="2.7" stroke-linecap="square" stroke-linejoin="miter"/></svg>`;
const wordmark = site => `${MARK}<span class="word" aria-hidden="true">Presets</span>`;

export function layout({ site, path, title, description, body, jsonld = [], scripts = [], noindex = false, og = '/og.png', ogAlt = '' }) {
  const url = site.url + path;
  const fullTitle = path === '/' ? title : `${title} · ${site.name}`;
  const ld = jsonld.map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${META_CSP}">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(site.url + og)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(ogAlt || `${site.name}: read-only MCP presets for Claude Code, Codex and Cursor`)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(site.url + og)}">
<meta name="theme-color" content="#d71f28">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/inter-var-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/style.css">
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="logo" href="/" aria-label="${esc(site.name)} home">${wordmark(site)}</a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav id="site-nav" aria-label="Main">
      ${NAV.map(([h, l, c]) => `<a href="${h}"${c ? ` class="${c}"` : ''}${(h === '/#tools' ? /^\/(tools|category)\//.test(path) : path.startsWith(h)) ? ` aria-current="${h === '/#tools' ? 'true' : 'page'}"` : ''}>${l}</a>`).join('')}
    </nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <div class="footer-grid">
      <div>
        <p class="logo small-logo" role="img" aria-label="${esc(site.name)}">${MARK}<span class="word" aria-hidden="true">Presets</span></p>
        <p class="muted small">${esc(site.tagline)}.</p>
        <p class="small"><strong>A RED Standard product.</strong> <span class="muted">© ${(site.data_checked || '').slice(0, 4)} ${esc(site.owner?.legal_name || site.owner?.organization || 'RED Standard')}.</span></p>
      </div>
      <div class="small">
        <p><a href="/how-we-label/">How we label</a> · <a href="/about/">About</a> · <a href="/terms/">Terms</a> · <a href="/disclosure/">Disclosure policy</a> · <a href="/sitemap.xml">Sitemap</a></p>
        ${site.launch?.email_live === true ? '' : '<p class="email-soon" data-email-soon>Heads up: our email addresses (hello@, security@, corrections@) aren\'t live yet. They start working at launch.</p>'}
        <p class="muted">Labels are provisional (from docs, not sandbox-tested), checked ${esc(site.data_checked_label)}. Not legal or security advice. Snippets <a href="/LICENSE-SNIPPETS.txt">MIT-0</a> · code <a href="/LICENSE.txt">MIT</a> · data <a href="/data/tools.json">tools.json</a> under <a href="https://creativecommons.org/licenses/by/4.0/" rel="noopener">CC BY 4.0</a>.</p>
      </div>
    </div>
  </div>
</footer>
<script src="/assets/site.js" defer></script>
${scripts.map(s => `<script type="module" src="${s}"></script>`).join('\n')}
</body>
</html>
`;
}
