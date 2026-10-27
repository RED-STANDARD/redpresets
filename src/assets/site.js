// Small progressive enhancements. The site works without JS except the lock-down tool.
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

// mobile nav
const toggle = document.querySelector('.nav-toggle');
const nav = document.getElementById('site-nav');
if (toggle && nav) {
  const setOpen = open => { nav.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); };
  toggle.addEventListener('click', () => setOpen(!nav.classList.contains('open')));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && nav.classList.contains('open')) { setOpen(false); toggle.focus(); } });
  nav.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
}

// copy buttons (also used for code blocks the lock-down tool renders later)
document.addEventListener('click', async e => {
  const btn = e.target.closest('.copy');
  if (!btn) return;
  const code = btn.parentElement.querySelector('pre');
  try {
    await navigator.clipboard.writeText(code.innerText);
    btn.textContent = 'Copied'; btn.classList.add('done');
  } catch { btn.textContent = 'Select & copy'; }
  setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1600);
});

// tabs (ARIA tabs with arrow keys)
function initTabs(root = document) {
  for (const tabs of $$('[data-tabs]', root)) {
    if (tabs.dataset.ready) continue; tabs.dataset.ready = '1';
    const list = $$('[role=tab]', tabs);
    const select = t => {
      for (const x of list) {
        const on = x === t;
        x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
        document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
      }
    };
    list.forEach((t, i) => {
      t.addEventListener('click', () => select(t));
      t.addEventListener('keydown', e => {
        const n = e.key === 'ArrowRight' ? list[(i + 1) % list.length] : e.key === 'ArrowLeft' ? list[(i - 1 + list.length) % list.length]
          : e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : null;
        if (n) { select(n); n.focus(); e.preventDefault(); }
      });
    });
  }
}
initTabs();
window.redInitTabs = initTabs;

// tool table filter
const q = document.querySelector('[data-filter-input]');
if (q) {
  const rows = $$('table.tools tbody tr');
  const empty = document.querySelector('[data-filter-empty]');
  let mode = 'all';
  const apply = () => {
    const term = q.value.trim().toLowerCase();
    let shown = 0;
    for (const r of rows) {
      const ok = (!term || r.dataset.name.includes(term)) && (mode === 'all' || r.dataset.preset === mode);
      r.hidden = !ok; if (ok) shown++;
    }
    if (empty) empty.hidden = shown > 0;
  };
  q.addEventListener('input', apply);
  for (const b of $$('[data-filter]')) b.addEventListener('click', () => {
    mode = b.dataset.filter;
    for (const x of $$('[data-filter]')) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
    apply();
  });
}

// placeholder newsletter forms: never submit anywhere
for (const f of $$('form[data-placeholder-form]')) f.addEventListener('submit', e => {
  e.preventDefault();
  const msg = f.querySelector('[data-form-msg]');
  msg.textContent = "Thanks — but signup isn't live yet, so nothing was sent or saved. Check back soon.";
});
