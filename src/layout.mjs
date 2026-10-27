import { esc } from './html.mjs';

const NAV = [
  ['/#tools', 'Tools'],
  ['/lockdown/', 'Lock down my config'],
  ['/incidents/', 'Incidents'],
  ['/deprecated/', 'Deprecated'],
  ['/how-we-label/', 'How we label'],
  ['/newsletter/', 'Newsletter']
];

export function layout({ site, path, title, description, body, jsonld = [], scripts = [], noindex = false }) {
  const url = site.url + path;
  const fullTitle = path === '/' ? `${site.name} — ${site.tagline}` : `${title} · ${site.name}`;
  const ld = jsonld.map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'self'; object-src 'none'">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(url)}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#0f7a3d">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/style.css">
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="logo" href="/" aria-label="${esc(site.name)} home"><span class="logo-mark" aria-hidden="true">✓</span><span><b>RED</b>Presets<span class="tld">.dev</span></span></a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button>
    <nav id="site-nav" aria-label="Main">
      ${NAV.map(([h, l]) => `<a href="${h}"${(h !== '/#tools' && path.startsWith(h)) ? ' aria-current="page"' : ''}>${l}</a>`).join('')}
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
        <p class="logo small-logo"><span class="logo-mark" aria-hidden="true">✓</span><span><b>RED</b>Presets<span class="tld">.dev</span></span></p>
        <p class="muted small">${esc(site.tagline)}. A RED product.</p>
      </div>
      <div class="small">
        <p><a href="/how-we-label/">How we label</a> · <a href="/about/">About &amp; disclaimer</a> · <a href="/newsletter/">Newsletter</a> · <a href="/sitemap.xml">Sitemap</a></p>
        <p class="muted">Labels marked <sup>*</sup> are provisional: taken from docs, not yet confirmed in our sandbox. Data checked ${esc(site.data_checked_label)}. Not legal or security advice.</p>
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
