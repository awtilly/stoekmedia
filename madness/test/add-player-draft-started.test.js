const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('vm');
const { createApp } = require('./_harness');

/* The commissioner's "add a player" and "join as player" ask for the new player's PIN. While that box is open the
 * draft can be started on another phone (a second commissioner, or the same person on a laptop). The draft order is
 * fixed at the start, so a player added after it has no turn and no teams, and removePlayer refuses to take them
 * off again until the draft is reset. Joining by yourself (selfRegister) already refuses; these two did not. */
let pagesLoaded = false;
function pagesApp() {
  const app = createApp();
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'pn' ? { value: 'Mike', focus() {} } : null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.render = () => { app.__calls.render++; };
  app.roomId = 'POOL';
  app.requireAdmin = async () => true;
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
  app.S.ds = { started: false, complete: false, order: [], cp: 0 };
  return app;
}
// What a room update does when another phone started the draft: S.ds is replaced by the started one.
const startElsewhere = app => { app.S.ds = { started: true, complete: false, order: ['a', 'b', 'b', 'a'], cp: 0 }; };
const names = app => app.S.players.map(p => p.name);
const lastToast = app => app.__calls.toasts[app.__calls.toasts.length - 1];

test('addPlayer: the draft starts on another phone while the PIN box is open -> nobody is added', async () => {
  const app = pagesApp();
  app.appPrompt = async () => { startElsewhere(app); return '1234'; };
  await app.addPlayer();
  assert.deepEqual(names(app), ['Ann', 'Bob']);
  assert.equal(app.__calls.saveState, 0);
  assert.match(lastToast(app), /draft has started/);
});

test('addPlayer: the draft has not started -> the player is added as before', async () => {
  const app = pagesApp();
  app.appPrompt = async () => '1234';
  await app.addPlayer();
  assert.deepEqual(names(app), ['Ann', 'Bob', 'Mike']);
  assert.equal(app.__calls.saveState, 1);
});

test('adminJoinAsPlayer: the draft starts while the PIN box is open -> not added, no seat taken', async () => {
  const app = pagesApp();
  app.eval('adminUnlocked = true');
  const answers = ['Mike', '1234'];
  app.appPrompt = async () => { const a = answers.shift(); if (a === '1234') startElsewhere(app); return a; };
  await app.adminJoinAsPlayer();
  assert.deepEqual(names(app), ['Ann', 'Bob']);
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.__calls.saveState, 0);
  assert.match(lastToast(app), /draft has started/);
  app.eval('adminUnlocked = false');
});

test('adminJoinAsPlayer: the draft has not started -> joined as before', async () => {
  const app = pagesApp();
  app.eval('adminUnlocked = true');
  const answers = ['Mike', '1234'];
  app.appPrompt = async () => answers.shift();
  await app.adminJoinAsPlayer();
  assert.deepEqual(names(app), ['Ann', 'Bob', 'Mike']);
  assert.equal(app.getMyPlayerId(), app.S.players[2].id);
  app.eval('adminUnlocked = false');
});
