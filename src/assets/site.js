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
    let moved = false;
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
      // On a phone the panel can start below the fold: bring the tab row and panel up.
      if (moved) { const p = document.getElementById(t.getAttribute('aria-controls')).getBoundingClientRect(); if (p.top > innerHeight - 140) tabs.scrollIntoView({ block: 'start' }); }
    };
    list.forEach((t, i) => {
      t.addEventListener('click', () => { moved = true; select(t); moved = false; });
      t.addEventListener('keydown', e => {
        const n = e.key === 'ArrowRight' ? list[(i + 1) % list.length] : e.key === 'ArrowLeft' ? list[(i - 1 + list.length) % list.length]
          : e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : null;
        if (n) { moved = true; select(n); moved = false; n.focus(); e.preventDefault(); }
      });
    });
  }
}
initTabs();
window.redInitTabs = initTabs;

// tool table filter: free text over name/vendor/package/labels/flags, plus one chip
const q = document.querySelector('[data-filter-input]');
if (q) {
  // home: card grid ([data-tool-list] > li.tile); category pages: table.tools rows
  const list = document.querySelector('[data-tool-list]');
  const table = list || document.querySelector('table.tools');
  const rows = list ? $$(':scope > li', list) : $$('tbody tr', table);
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
    const clr = document.querySelector('[data-filter-clear]');
    if (clr) clr.textContent = q.value.trim() && mode !== 'all' ? 'Clear search and filters' : mode !== 'all' ? 'Clear filters' : 'Clear search';
    const thead = table.querySelector('thead'); if (thead) thead.hidden = shown === 0;
    if (count) count.textContent = `${shown} tool${shown === 1 ? '' : 's'} shown`;
    // chip counts follow the text query, so "Can delete 12" never sits next to 4 visible rows
    for (const b of $$('[data-filter]')) {
      const n = b.querySelector('.n'); if (!n) continue;
      n.textContent = rows.filter(r => terms.every(t => r.dataset.name.includes(t)) && match(r, b.dataset.filter)).length;
    }
    // shareable: /?q=aws&f=preset:none#tools
    const u = new URL(location.href);
    q.value.trim() ? u.searchParams.set('q', q.value.trim()) : u.searchParams.delete('q');
    mode !== 'all' ? u.searchParams.set('f', mode) : u.searchParams.delete('f');
    if (u.href !== location.href) history.replaceState(null, '', u);
  };
  const setMode = m => {
    mode = $$('[data-filter]').some(x => x.dataset.filter === m) ? m : 'all';
    for (const x of $$('[data-filter]')) { const on = x.dataset.filter === mode; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }
  };
  const params = new URLSearchParams(location.search);
  if (params.has('q')) q.value = params.get('q');
  if (params.has('f')) setMode(params.get('f'));
  q.addEventListener('input', apply);
  for (const b of $$('[data-filter]')) b.addEventListener('click', () => { setMode(b.dataset.filter); apply(); });
  document.querySelector('[data-filter-clear]')?.addEventListener('click', () => { q.value = ''; setMode('all'); apply(); q.focus(); });
  if (q.value || mode !== 'all') apply();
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
      sortBy(th, cycle[(cycle.indexOf(th.getAttribute('aria-sort')) + 1) % 3], true);
    });
  }
  const sortBy = (th, next, save) => {
    const key = th.dataset.sort;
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
    // shareable like the filters: ?sort=risk-desc
    if (save && table === document.querySelector('table.tools')) {
      const u = new URL(location.href);
      next ? u.searchParams.set('sort', `${key}-${next === 'descending' ? 'desc' : 'asc'}`) : u.searchParams.delete('sort');
      if (u.href !== location.href) history.replaceState(null, '', u);
    }
  };
  const m = table === document.querySelector('table.tools') && /^(\w+)-(asc|desc)$/.exec(new URLSearchParams(location.search).get('sort') || '');
  const th0 = m && $$('th[data-sort]', table).find(x => x.dataset.sort === m[1]);
  if (th0) sortBy(th0, m[2] === 'desc' ? 'descending' : 'ascending', false);
}

// hero search: hands the query to the tool table filter (shown only when JS runs)
const hs = document.querySelector('[data-hero-search]');
const tq = document.querySelector('[data-filter-input]');
if (hs && tq) {
  hs.hidden = false;
  const hq = hs.querySelector('input');
  const go = () => {
    tq.value = hq.value; tq.dispatchEvent(new Event('input'));
    document.getElementById('tools')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    tq.focus({ preventScroll: true });
  };
  hq.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  hs.querySelector('button').addEventListener('click', go);
}

// 404 search: sends the query to the home tool filter (form-action is 'none' in our CSP, so JS does the navigation)
const ss = document.querySelector('[data-site-search]');
if (ss) {
  ss.hidden = false;
  ss.addEventListener('submit', e => {
    e.preventDefault();
    const q = ss.querySelector('input').value.trim();
    location.href = q ? `/?q=${encodeURIComponent(q)}#tools` : '/#tools';
  });
}

// home card sort (select shown only when JS runs): shares ?sort= with the table pages
const sortSel = document.querySelector('[data-sort-select]');
const cardList = document.querySelector('[data-tool-list]');
if (sortSel && cardList) {
  sortSel.closest('.sortbox').hidden = false;
  const original = Array.from(cardList.children);
  const sortCards = (value, save) => {
    const m = /^(\w+)-(asc|desc)$/.exec(value || '');
    const items = original.slice();
    if (m && [...sortSel.options].some(o => o.value === value)) {
      const prop = 'sort' + m[1][0].toUpperCase() + m[1].slice(1);
      const dir = m[2] === 'desc' ? -1 : 1;
      const cmp = m[1] === 'risk' ? (a, b) => a.dataset[prop] - b.dataset[prop] : (a, b) => a.dataset[prop].localeCompare(b.dataset[prop]);
      items.sort((a, b) => dir * cmp(a, b) || a.dataset.sortName.localeCompare(b.dataset.sortName));
      sortSel.value = value;
    } else sortSel.value = '';
    cardList.append(...items);
    if (save) {
      const u = new URL(location.href);
      sortSel.value ? u.searchParams.set('sort', sortSel.value) : u.searchParams.delete('sort');
      if (u.href !== location.href) history.replaceState(null, '', u);
    }
  };
  sortSel.addEventListener('change', () => sortCards(sortSel.value, true));
  const initial = new URLSearchParams(location.search).get('sort');
  if (initial) sortCards(initial, false);
}
