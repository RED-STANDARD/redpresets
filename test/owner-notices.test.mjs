// Owner constraints: notices name no other company, About shows only owner-provided names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadData } from '../src/data.mjs';
import { aboutPage, termsPage, disclosurePage } from '../src/pages.mjs';

const d = loadData();
const text = p => p.body.replace(/<[^>]+>/g, ' ');

test('terms and disclosure name no other company', () => {
  for (const p of [termsPage(d), disclosurePage(d), aboutPage(d)]) {
    assert.doesNotMatch(text(p), /JetBrains|GitHub private advisory|umbrella/, p.path);
  }
  assert.match(text(termsPage(d)), /a monospace font, both under the SIL OFL/);
  assert.match(text(disclosurePage(d)), /a private security advisory on the repo/);
});

test('About names the organisation, and a person only when the owner sets one', () => {
  const site = { ...d.site, owner: { ...d.site.owner, person: '' } };
  const none = text(aboutPage({ ...d, site }));
  assert.match(none, /made and maintained by RED Standard,/);
  const named = text(aboutPage({ ...d, site: { ...site, owner: { ...site.owner, person: 'Owner Name' } } }));
  assert.match(named, /made by Owner Name at RED Standard/);
  assert.match(none, /A RED Standard product\./);
});

test('Terms date comes from terms_updated, not data_checked', () => {
  const t = text(termsPage({ ...d, site: { ...d.site, terms_updated: '2026-01-15', data_checked: '2026-11-02' } }));
  assert.match(t, /Last updated Jan 15, 2026/);
});
