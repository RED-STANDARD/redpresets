// Small progressive enhancements. The site works without JS except the lock-down tool.
document.documentElement.classList.add('js');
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
  // Copy the text as it will be used: drop removed (.del) lines and screen-reader labels.
  const pre = btn.closest('.code').querySelector('pre').cloneNode(true);
  for (const n of pre.querySelectorAll('.del, .sr')) n.remove();
  try {
    await navigator.clipboard.writeText(pre.textContent);
    btn.textContent = 'Copied'; btn.classList.add('done');
  } catch { btn.textContent = 'Select & copy'; }
  setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1600);
});

// tabs (ARIA tabs with arrow keys)
function initTabs(root = document) {
  for (const tabs of $$('[data-tabs]', root)) {
    if (tabs.dataset.ready) continue; tabs.dataset.ready = '1';
    const list = $$('[role=tab]', tabs);
    // Without JS all panels show; with JS only the selected one does.
    for (const t of list) document.getElementById(t.getAttribute('aria-controls')).hidden = t.getAttribute('aria-selected') !== 'true';
    const select = t => {
      for (const x of list) {
        const on = x === t;
        x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
        document.getElementById(x.getAttribute('aria-controls')).hidden = !on;
      }
      // keep the selected tab fully in view when the tab row scrolls (narrow screens)
      const bar = t.parentElement, r = t.getBoundingClientRect(), b = bar.getBoundingClientRect();
      if (r.right > b.right - 28) bar.scrollLeft += r.right - b.right + 32;
      else if (r.left < b.left) bar.scrollLeft -= b.left - r.left + 4;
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

// tool table filter: free text over name/vendor/package/labels/flags, plus one chip
const q = document.querySelector('[data-filter-input]');
if (q) {
  const table = document.querySelector('table.tools');
  const rows = $$('tbody tr', table);
  const empty = document.querySelector('[data-filter-empty]');
  const count = document.querySelector('[data-filter-count]');
  const echo = document.querySelector('[data-filter-q]');
  let mode = 'all';
  const match = (r, m) => {
    if (m === 'all') return true;
    const [k, v] = m.split(':');
    return k === 'flag' ? r.dataset.flags.split(' ').includes(v) : r.dataset[k] === v;
  };
  const apply = () => {
    const terms = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const r of rows) {
      const ok = terms.every(t => r.dataset.name.includes(t)) && match(r, mode);
      r.hidden = !ok; if (ok) shown++;
    }
    if (empty) empty.hidden = shown > 0;
    if (echo) echo.textContent = q.value.trim() ? `“${q.value.trim()}”` : 'this filter';
    table.querySelector('thead').hidden = shown === 0;
    if (count) count.textContent = `${shown} tool${shown === 1 ? '' : 's'} shown`;
  };
  q.addEventListener('input', apply);
  for (const b of $$('[data-filter]')) b.addEventListener('click', () => {
    mode = b.dataset.filter;
    for (const x of $$('[data-filter]')) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }
    apply();
  });
  document.querySelector('[data-filter-clear]')?.addEventListener('click', () => {
    q.value = ''; mode = 'all';
    for (const x of $$('[data-filter]')) { const on = x.dataset.filter === 'all'; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }
    apply(); q.focus();
  });
  if (q.value) apply();
}

// sortable tool table columns (headers become buttons; aria-sort tells screen readers the order)
for (const table of $$('table.tools')) {
  const body = table.tBodies[0];
  const original = Array.from(body.rows);
  for (const th of $$('th[data-sort]', table)) {
    const key = th.dataset.sort;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'sort';
    btn.append(...th.childNodes);
    btn.insertAdjacentHTML('beforeend', '<span class="sort-ind" aria-hidden="true"></span>');
    th.append(btn);
    btn.addEventListener('click', () => {
      const first = th.dataset.sortFirst === 'desc' ? 'descending' : 'ascending';
      const cycle = [first, first === 'ascending' ? 'descending' : 'ascending', null];
      const next = cycle[(cycle.indexOf(th.getAttribute('aria-sort')) + 1) % 3];
      for (const x of $$('th[data-sort]', table)) x.removeAttribute('aria-sort');
      const rows = original.slice();
      if (next) {
        const prop = 'sort' + key[0].toUpperCase() + key.slice(1);
        const dir = next === 'descending' ? -1 : 1;
        const cmp = key === 'risk' ? (a, b) => a.dataset[prop] - b.dataset[prop] : (a, b) => a.dataset[prop].localeCompare(b.dataset[prop]);
        rows.sort((a, b) => dir * cmp(a, b) || a.dataset.sortName.localeCompare(b.dataset.sortName));
        th.setAttribute('aria-sort', next);
      }
      body.append(...rows);
    });
  }
}
