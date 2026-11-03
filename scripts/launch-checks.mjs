// Pure checks on data/site.json dates and launch switches, shared by validate.mjs and the tests.
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in YYYY-MM-DD (2026-11-31 is not). */
export const realDate = s => {
  if (!DATE.test(String(s))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** LAUNCH env value: 'on' (1/true/yes/on), 'off' (0/false/no/off/empty) or 'bad'. */
export function launchMode(v) {
  const L = String(v ?? '').trim();
  if (/^(1|true|yes|on)$/i.test(L)) return 'on';
  if (!L || /^(0|false|no|off)$/i.test(L)) return 'off';
  return 'bad';
}

/** Returns { errors, todo }: errors always fail; todo items fail only when launching. */
export function siteChecks(site, today = new Date().toISOString().slice(0, 10)) {
  const errors = [], todo = [];
  const launch = site.launch || {};
  if (launch.email_live !== true) todo.push('launch.email_live is false: hello@, security@ and corrections@ must deliver first');
  if (!launch.governing_law) todo.push('launch.governing_law is empty: the owner picks the state/country for the Terms');
  if (!site.owner?.organization) todo.push('owner.organization is empty: /about/ needs to say who makes the site');
  const tu = site.terms_updated;
  if (!realDate(tu || '')) errors.push(`site.terms_updated ${tu ?? '(missing)'} must be a real YYYY-MM-DD date (the Terms "Last updated" line)`);
  else if (tu > today) errors.push(`site.terms_updated ${tu} is in the future`);
  for (const k of ['data_checked', 'stats_fetched']) if (site[k] != null && !realDate(site[k])) errors.push(`site.${k} ${site[k]} is not a real date`);
  // Setting governing law adds section 9 to the Terms, so the "Last updated" date has to move with it.
  if (launch.governing_law) {
    const set = launch.governing_law_set;
    if (!realDate(set || '')) errors.push('launch.governing_law is set: also set launch.governing_law_set to the day you set it (YYYY-MM-DD), and bump site.terms_updated');
    else if (set > today) errors.push(`launch.governing_law_set ${set} is in the future`);
    else if (realDate(tu || '') && tu < set) errors.push(`site.terms_updated ${tu} is older than launch.governing_law_set ${set}: the Terms changed, so bump terms_updated`);
  }
  return { errors, todo };
}
