const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* While the join form is on the page a room update only refreshes the list of names (so typing survives). The line
 * above the form, "3 players · Draft not started · 2027 tournament", was left out of that refresh: on join night it
 * kept the number of the first draw while the names below it grew.
 *
 * Fake page as in join-screen-keep-typing.test.js: setting #app's innerHTML makes fresh elements for the ids in the
 * markup and counts as one rebuild of the form. */
function joinApp(players) {
  const app = createApp({ players });
  app.roomId = 'ROOM1';
  if (typeof globalThis.appTitleHTML !== 'function') globalThis.appTitleHTML = () => '<h1>Madness</h1>';
  const page = { els: {}, rebuilds: 0 };
  const appEl = {
    set innerHTML(html) {
      page.rebuilds++;
      page.els = {};
      for (const id of ['join-name', 'join-pin', 'join-returning', 'join-meta']) {
        if (!html.includes('id="' + id + '"')) continue;
        page.els[id] = { id, value: '', innerHTML: '' };
      }
      const m = html.match(/<p class="join-meta" id="join-meta">([\s\S]*?)<\/p>/);
      if (page.els['join-meta']) page.els['join-meta'].innerHTML = m ? m[1] : 'NOT FOUND';
      page.html = html;
    }
  };
  app.document = { getElementById: id => (id === 'app' ? appEl : page.els[id] || null), querySelector: () => null, addEventListener() {} };
  return { app, page };
}
const P = (id, name) => ({ id, name, pinHash: 'x:y', teamIds: [] });

test('first draw: the line says how many players the room has', () => {
  const { app, page } = joinApp([P('p1', 'Ann')]);
  app.renderJoinScreen();
  assert.match(page.els['join-meta'].innerHTML, /^1 player · Draft not started/);
});

test('two more join while the form is on the page: the line follows, the form is not rebuilt', () => {
  const { app, page } = joinApp([P('p1', 'Ann')]);
  app.renderJoinScreen();
  const nameEl = page.els['join-name'];
  nameEl.value = 'Cat';
  app.S.players = [P('p1', 'Ann'), P('p2', 'Bob'), P('p3', 'Dee')];
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1, 'the form was not rebuilt');
  assert.equal(page.els['join-name'], nameEl);
  assert.equal(nameEl.value, 'Cat');
  assert.match(page.els['join-meta'].innerHTML, /^3 players · Draft not started/);
});

test('a player is removed while the form is on the page: the number goes down too', () => {
  const { app, page } = joinApp([P('p1', 'Ann'), P('p2', 'Bob')]);
  app.renderJoinScreen();
  assert.match(page.els['join-meta'].innerHTML, /^2 players/);
  app.S.players = [P('p1', 'Ann')];
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1);
  assert.match(page.els['join-meta'].innerHTML, /^1 player ·/);
});

test('the commissioner changes the year meanwhile: the line shows it, escaped as before', () => {
  const { app, page } = joinApp([P('p1', 'Ann')]);
  app.S.year = '2026';
  app.renderJoinScreen();
  assert.match(page.els['join-meta'].innerHTML, /2026 tournament$/);
  app.S.year = '<2027>';
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1);
  assert.match(page.els['join-meta'].innerHTML, /&lt;2027&gt; tournament$/);
});

test('the draft starts: the form is rebuilt as before and the line says so', () => {
  const { app, page } = joinApp([P('p1', 'Ann'), P('p2', 'Bob')]);
  app.renderJoinScreen();
  app.S.ds = { started: true, complete: false, cp: 0, order: ['p1', 'p2'] };
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 2);
  assert.match(page.els['join-meta'].innerHTML, /^2 players · Draft in progress/);
});
