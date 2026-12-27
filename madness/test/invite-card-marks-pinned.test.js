const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The "Invite Players" card (Draft page before the draft, and Settings), read from what inviteCardHTML() draws:
 * no card for the pool kept on this phone, what the card says with and without an invite code, the Share button,
 * and the commissioner's button ("Require invite code" / "New invite code") only on an unlocked phone. */
let pagesLoaded = false;
function inviteApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.S.joinKey = undefined;
  return app;
}
// roomId and adminUnlocked are top-level lets of the app: they are set where the app reads them, and put back after.
function card(app, room, admin = false) {
  const before = vm.runInThisContext('[roomId, adminUnlocked]');
  vm.runInThisContext('roomId = ' + JSON.stringify(room) + '; adminUnlocked = ' + (admin ? 'true' : 'false'));
  try { return app.inviteCardHTML(); } finally { vm.runInThisContext('roomId = ' + JSON.stringify(before[0]) + '; adminUnlocked = ' + (before[1] ? 'true' : 'false')); }
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const note = html => { const m = html.match(/<p style="font-size:13px;color:var\(--g500\);margin-bottom:10px">(.*?)<\/p>/s); assert.ok(m, 'the card has its note'); return m[1]; };
const buttons = html => [...html.matchAll(/<button class="([^"]*)" onclick="([^"]*)">([^<]*)<\/button>/g)].map(m => [m[1], m[2], m[3]]);
const SHARE = ['btn btn-primary', 'shareRoomLink()', 'Share invite link'];

test('no card for the pool kept on this phone', () => {
  const app = inviteApp();
  assert.equal(card(app, null), '');
  assert.equal(card(app, null, true), '');
  app.S.joinKey = 'K7Q2';
  assert.equal(card(app, null, true), '');
});

test('a room without an invite code: the room code is enough, and the card says so', () => {
  const html = card(inviteApp(), 'POOL1');
  assert.match(html, /^<div class="card" style="margin-bottom:14px"><span class="label">Invite Players<\/span>/);
  assert.equal(note(html), 'Anyone who knows the room code can join this pool.');
  assert.doesNotMatch(html, /invite-code/);
  assert.deepEqual(buttons(html), [SHARE]);
});

test('a room with an invite code: the card shows the code, written out safely', () => {
  const app = inviteApp();
  app.S.joinKey = 'K7Q2';
  const html = card(app, 'POOL1');
  assert.equal(note(html), 'Anyone with the link can join. People who type the room code also need the invite code <span class="invite-code">K7Q2</span>');
  assert.deepEqual(buttons(html), [SHARE]);
  app.S.joinKey = '<b>&"';
  const safe = app.escapeHtml('<b>&"');
  assert.notEqual(safe, '<b>&"');
  assert.ok(note(card(app, 'POOL1')).endsWith('<span class="invite-code">' + safe + '</span>'));
  assert.equal(text(card(app, 'POOL1')).includes('Anyone who knows the room code'), false);
});

test('the commissioner\'s button: only on an unlocked phone, named for what it will do', () => {
  const app = inviteApp();
  assert.deepEqual(buttons(card(app, 'POOL1', true)), [SHARE, ['btn btn-secondary', 'newInviteCode()', 'Require invite code']]);
  assert.deepEqual(buttons(card(app, 'POOL1', false)), [SHARE]);
  app.S.joinKey = 'K7Q2';
  assert.deepEqual(buttons(card(app, 'POOL1', true)), [SHARE, ['btn btn-secondary', 'newInviteCode()', 'New invite code']]);
  assert.deepEqual(buttons(card(app, 'POOL1', false)), [SHARE]);
});

test('drawing the card leaves the room and the lock as they were', () => {
  const before = vm.runInThisContext('[roomId, adminUnlocked]');
  card(inviteApp(), 'POOL1', true);
  assert.deepEqual(vm.runInThisContext('[roomId, adminUnlocked]'), before);
});
