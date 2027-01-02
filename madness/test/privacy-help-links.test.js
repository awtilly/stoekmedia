const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The privacy policy and the help page had no link anywhere inside the app: they could only be found from the
 * App Store listing or by typing the address. The lobby and the join screen (the two pages everybody passes, with
 * or without a commissioner PIN) now end with "Privacy · Help".
 *
 * The links always go to the public pages and open outside the app: inside the iOS shell the app is served from
 * capacitor://localhost, where a relative link would swap the app for a page with no way back. */
function pageApp(opts) {
  const app = createApp(opts);
  if (typeof globalThis.appTitleHTML !== 'function') globalThis.appTitleHTML = () => '<h1>Madness</h1>';
  const page = { html: '' };
  const appEl = { set innerHTML(html) { page.html = html; } };
  app.document = { getElementById: id => (id === 'app' ? appEl : null), querySelector: () => null, addEventListener() {} };
  app.repositionInstallBanner = () => {};
  return { app, page };
}

function links(html) {
  return [...html.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map(m => ({ attrs: m[1], text: m[2] }));
}

function checkLegalLinks(html) {
  const found = links(html).filter(l => /privacy\.html|support\.html/.test(l.attrs));
  assert.deepEqual(found.map(l => l.text), ['Privacy', 'Help']);
  assert.match(found[0].attrs, /href="https:\/\/stoekmedia\.com\/madness\/privacy\.html"/);
  assert.match(found[1].attrs, /href="https:\/\/stoekmedia\.com\/madness\/support\.html"/);
  for (const l of found) {
    assert.match(l.attrs, /target="_blank"/, 'opens outside the app, the app stays where it is');
    assert.match(l.attrs, /rel="noopener"/);
  }
}

test('the lobby ends with links to the privacy policy and the help page', () => {
  const { app, page } = pageApp();
  app.roomId = null;
  app.renderLobby();
  checkLegalLinks(page.html);
  assert.ok(page.html.indexOf('legal-links') > page.html.indexOf('Play Offline Instead'), 'below the last button');
});

test('the join screen has them too, below "Switch Tournament"', () => {
  const { app, page } = pageApp({ players: [{ id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] }] });
  app.roomId = 'ROOM1';
  app.renderJoinScreen();
  checkLegalLinks(page.html);
  assert.ok(page.html.indexOf('legal-links') > page.html.indexOf('Switch Tournament'));
});

test('the links are full addresses of the public site, never relative ones', () => {
  const { app } = pageApp();
  const html = app.legalLinksHTML();
  assert.equal((html.match(/href="/g) || []).length, 2);
  assert.equal((html.match(/href="https:\/\/stoekmedia\.com\/madness\//g) || []).length, 2);
});
