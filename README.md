# RED Presets (redpresets.dev)

Read-only MCP presets for DevOps/SRE AI agents (Claude Code, Codex, Cursor).
A static site with no runtime dependencies, built from JSON files in `data/`.

**Status: v1, local only. Not deployed. Every label is provisional and every preset is unverified until it has been sandbox-tested.**

## Commands

```sh
npm run build          # data/ -> dist/ (about 0.1 s)
npm run validate       # data schema, links, anchors, sitemap, SEO, CSP checks
npm test               # engine, edge-case, preset and contrast tests (node --test)
npm run contrast       # WCAG AA check of every colour-token pair, light + dark
npm run brand          # regenerate favicon.svg/.ico, apple-touch-icon.png, og.png into src/static/
npm run preview        # build + serve at http://localhost:4173
npm run screenshots    # headless Chrome: pages x desktop/mobile, plus a lock-down tool run (needs playwright-core and Chrome)
npm run refresh-stats  # GitHub stats: dry run, flags changes; add -- --write to update data
```

Requires Node 20 or newer. The only devDependency is `playwright-core`, and only for screenshots.

## Layout

```
data/
  site.json, categories.json, incidents.json
  tools/<slug>.json        one file per MCP server: labels, read-only actions, base config, sources
  stats-changes.jsonl      log written by refresh-stats --write
src/
  data.mjs html.mjs components.mjs layout.mjs pages.mjs presets.mjs
  assets/lockdown.js       lock-down engine (pure ESM; used by the browser, the build and the tests)
  assets/lockdown-ui.js    browser UI for /lockdown/
  assets/site.js style.css  brand: red accent, ink read-only badge, amber write, magenta destructive/errors (no green)
  static/                  favicon, OG image, touch icon (from scripts/brand.mjs), copied to dist/ as-is
scripts/ build.mjs serve.mjs validate.mjs screenshots.mjs refresh-stats.mjs brand.mjs contrast.mjs
test/    lockdown.test.mjs edge-cases.test.mjs presets.test.mjs contrast.test.mjs samples/
```

## How presets are made

Presets are not written by hand. At build time each tool's `base_config` (the vendor's
documented install snippet) goes through the same `lockServer()` engine that the
/lockdown/ page runs in the browser. Change a tool's `lockdown.actions` and its page and the tool update together.

## Adding a tool

1. Add `data/tools/<slug>.json` (copy a similar tool).
2. Put a source URL and a `checked` date on every claim. Keep `labels.provisional: true` and `tested.status: "unverified"` until the tool has been sandbox-tested.
3. Run `npm test && npm run build && npm run validate`.

## Deploy (not done; needs owner approval)

Cloudflare Pages: build command `npm run build`, output dir `dist`. `_headers` is included.
