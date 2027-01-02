const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp } = require('./_harness');

/* The invite page (renderJoinScreen in js/50-auth.js): when it asks for an invite code, and what its status line
 * says. Found by changing the file one operator at a time: each rule below could be turned around and the whole
 * suite stayed green. No app code changes with this file. */

function joinPage(state) {
  const app = createApp(state);
  app.roomId = 'ROOM1';
  vm.runInThisContext('_awaitingRoom = false; _joinScreenKey = null;');
  if (typeof globalThis.appTitleHTML !== 'function') globalThis.appTitleHTML = () => '<h1>Madness</h1>';
  const page = { html: '' };
  const appEl = { set innerHTML(html) { page.html = html; } };
  app.document = { getElementById: id => (id === 'app' ? appEl : null), querySelector: () => null, addEventListener() {} };
  page.draw = () => { vm.runInThisContext('_joinScreenKey = null;'); app.renderJoinScreen(); return page.html; };
  return { app, page };
}
const ann = { id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] };
const ds = (started, complete) => ({ order: [], cp: 0, started, complete });

test('invite page: a pool without an invite code never shows the invite-code box', () => {
  const { page } = joinPage({ players: [ann] });
  assert.doesNotMatch(page.draw(), /id="join-key"/);
});

test('invite page: a pool with an invite code asks for it on a phone that does not have it', () => {
  const { app, page } = joinPage({ players: [ann], joinKey: 'ABC123' });
  assert.match(page.draw(), /id="join-key"/, 'nothing stored on this phone');
  app.localStorage.setItem('mm4_key_ROOM1', 'OLD999');
  assert.match(page.draw(), /id="join-key"/, 'an older code is stored');
});

test('invite page: a phone that came in through the invite link is not asked for the code again', () => {
  const { app, page } = joinPage({ players: [ann], joinKey: 'ABC123' });
  app.localStorage.setItem('mm4_key_ROOM1', 'ABC123');
  assert.doesNotMatch(page.draw(), /id="join-key"/);
});

test('invite page: the status line says where the draft stands', () => {
  const before = joinPage({ players: [ann], ds: ds(false, false) });
  assert.match(before.page.draw(), /1 player · Draft not started/);
  const during = joinPage({ players: [ann], ds: ds(true, false) });
  assert.match(during.page.draw(), /1 player · Draft in progress/);
  const after = joinPage({ players: [ann], ds: ds(true, true) });
  assert.match(after.page.draw(), /1 player · Draft complete/);
});

test('invite page on the website: the line that points iPhone users to the app is there', () => {
  const { page } = joinPage({ players: [ann] });
  assert.match(page.draw(), /Get the app<\/a> for draft alerts/);
});

test('invite page: the join form asks for a PIN of four digits, in its text and in its box', () => {
  const { page } = joinPage({ players: [ann] });
  const html = page.draw();
  assert.match(html, /Pick a name and a 4-digit PIN\./);
  assert.match(html, /id="join-pin"[^>]*maxlength="4"/);
});
