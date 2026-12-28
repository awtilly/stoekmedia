const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The invite page (what a visitor sees before they have a name in the room), the lines no other test read: the
 * count for an empty room, the room code written out safely, the two headings once a draft has started, what the
 * Join and Switch Tournament buttons do, the "or" between the form and the names, and when a redraw builds the
 * page again instead of only refreshing the names. */
function joinApp(players, roomId = 'ROOM1') {
  const app = createApp({ players });
  app.roomId = roomId;
  vm.runInThisContext('_joinScreenKey = null; _awaitingRoom = false;');
  if (typeof globalThis.appTitleHTML !== 'function') globalThis.appTitleHTML = () => '<h1>Madness</h1>';
  if (typeof globalThis.legalLinksHTML !== 'function') globalThis.legalLinksHTML = () => '';
  const page = { els: {}, rebuilds: 0, html: '' };
  const appEl = {
    set innerHTML(html) {
      page.rebuilds++;
      page.els = {};
      for (const id of ['join-name', 'join-pin', 'join-key', 'join-returning', 'join-meta']) {
        if (html.includes('id="' + id + '"')) page.els[id] = { id, value: '', innerHTML: '' };
      }
      page.html = html;
    }
  };
  app.document = { getElementById: id => (id === 'app' ? appEl : page.els[id] || null), querySelector: () => null, addEventListener() {} };
  return { app, page };
}
const ann = { id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] };
const bob = { id: 'p2', name: 'Bob', pinHash: 'x:y', teamIds: [] };
const draft = (started, complete) => ({ order: ['p1', 'p2'], cp: 0, started, complete });
const OR = '<div class="lobby-or">or</div>';

test('invite page: a room nobody has joined yet says "0 players"', () => {
  const { app, page } = joinApp([]);
  app.renderJoinScreen();
  assert.match(page.html, /<p class="join-meta"[^>]*>0 players · Draft not started/);
});

test('invite page: the room code is written out safely', () => {
  const { app, page } = joinApp([ann], 'A<b>&');
  app.renderJoinScreen();
  const safe = globalThis.escapeHtml('A<b>&');
  assert.notEqual(safe, 'A<b>&');
  assert.ok(page.html.includes("You're invited to <strong>" + safe + '</strong>'), page.html.slice(0, 400));
});

test('invite page: once a draft has started the heading says so, and "finished" only when it is over', () => {
  const heading = (complete) => {
    const { app, page } = joinApp([ann, bob]);
    app.S.ds = draft(true, complete);
    app.renderJoinScreen();
    assert.ok(!page.els['join-name'], 'no join form');
    return page.html.match(/<div class="lobby-card">\s*<h3>([^<]*)<\/h3>/)[1];
  };
  assert.equal(heading(false), 'The draft has started');
  assert.equal(heading(true), 'This draft is finished');
});

test('invite page: Join joins, Switch Tournament goes back to the lobby', () => {
  const { app, page } = joinApp([ann]);
  app.renderJoinScreen();
  assert.match(page.html, /<button class="btn btn-primary"[^>]* onclick="selfRegister\(\)">Join<\/button>/);
  assert.match(page.html, /<button class="btn btn-secondary btn-sm" onclick="goHome\(\)">Switch Tournament<\/button>/);
});

test('invite page: "or" stands between the join form and the names, and not when there is no form', () => {
  const first = (ds) => {
    const { app, page } = joinApp([ann, bob]);
    if (ds) app.S.ds = ds;
    app.renderJoinScreen();
    return page.html.match(/<div id="join-returning">([\s\S]*?)<h3>Already in this pool\?<\/h3>/)[1];
  };
  assert.ok(first(null).includes(OR), 'before the draft: the form, "or", the names');
  assert.ok(!first(draft(true, false)).includes(OR), 'draft started: no form, no "or"');
  assert.ok(!first(draft(true, true)).includes(OR), 'draft over: no form, no "or"');
  assert.ok(globalThis._joinReturningHTML([ann], false).includes(OR));
  assert.ok(!globalThis._joinReturningHTML([ann], true).includes(OR));
});

test('invite page: a room that starts asking for an invite code builds the form again, with the box for it', () => {
  const { app, page } = joinApp([ann]);
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1);
  assert.ok(!page.els['join-key']);
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1, 'nothing changed: the form stays');
  app.S.joinKey = 'ABC123';
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 2);
  assert.ok(page.els['join-key'], 'the invite-code box is on the page');
});

test('invite page: with no join form on the page a redraw draws the whole page', () => {
  const { app, page } = joinApp([ann, bob]);
  app.S.ds = draft(true, false);
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 1);
  app.S.ds = draft(true, true); // the draft ends while the page is open: the heading has to follow
  app.renderJoinScreen();
  assert.equal(page.rebuilds, 2);
  assert.match(page.html, /<h3>This draft is finished<\/h3>/);
});
