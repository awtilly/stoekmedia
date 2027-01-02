const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft lobby: the remove button beside the two "move" arrows took a player out at one tap (seat, PIN and place in
 * the draft order gone). It now asks first; removePlayer() itself is not changed. */
let pagesLoaded = false;
function lobby() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = null;
  app.getMyPlayerId = () => null;
  app.inviteCardHTML = () => '';
  app.render = () => {};
  vm.runInThisContext('adminUnlocked = true');
  const seen = { asked: [], toasts: [], answer: true, during: null };
  app.requireAdmin = async () => true;
  app.showToast = m => { seen.toasts.push(String(m)); };
  app.appConfirm = async (message, opts) => { seen.asked.push([String(message), opts]); if (seen.during) seen.during(); return seen.answer; };
  app.S.teams = [];
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [], pinHash: 'h1' }, { id: 'p2', name: 'Bo', teamIds: [], pinHash: 'h2' }, { id: 'p3', name: 'Cy', teamIds: [] }];
  app.S.ds = { order: [], cp: 0, started: false, complete: false };
  seen.restore = () => { app.roomId = null; };
  return { app, seen };
}
const names = app => app.S.players.map(p => p.name).join(',');

test('the lobby remove button goes through removePlayerAsked', t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  const c = { innerHTML: '' };
  app.renderDraft(c);
  assert.equal((c.innerHTML.match(/onclick="removePlayerAsked\('p\d'\)"/g) || []).length, 3);
  assert.doesNotMatch(c.innerHTML, /onclick="removePlayer\(/);
});

test('one tap asks, names the player, and removes nobody while the answer is open or after Cancel', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  seen.answer = false;
  seen.during = () => { assert.equal(names(app), 'Ann,Bo,Cy', 'nobody removed while the question is open'); };
  await app.removePlayerAsked('p2');
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0][0], 'Remove Bo from this pool? Their place in the draft order and their PIN are deleted. To come back they have to join again.');
  assert.equal(seen.asked[0][1].confirmLabel, 'Remove');
  assert.equal(seen.asked[0][1].danger, true);
  assert.equal(names(app), 'Ann,Bo,Cy');
  assert.equal(app.__calls.saveState, 0);
});

test('"Remove" takes that player out and saves, the others keep their order', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  await app.removePlayerAsked('p2');
  assert.equal(seen.asked.length, 1);
  assert.equal(names(app), 'Ann,Cy');
  assert.equal(app.__calls.saveState, 1);
  assert.deepEqual(seen.toasts, []);
});

test('once the draft has started there is no question: removePlayer refuses with its own message', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  app.S.ds = { order: ['p1', 'p2', 'p3'], cp: 0, started: true, complete: false };
  await app.removePlayerAsked('p2');
  assert.equal(seen.asked.length, 0);
  assert.equal(names(app), 'Ann,Bo,Cy');
  assert.match(seen.toasts[0], /^The draft has started\. Reset the draft before removing a player\.$/);
});

test('the pool was left while the question was open: nobody is removed, and it says so', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  app.roomId = 'ROOM1';
  seen.during = () => { app.roomId = 'ROOM2'; };
  await app.removePlayerAsked('p2');
  assert.equal(names(app), 'Ann,Bo,Cy');
  assert.equal(app.__calls.saveState, 0);
  assert.deepEqual(seen.toasts, ['Nobody was removed: you left that pool.']);
});

test('the player went away while the question was open (removed elsewhere): nothing more happens', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  seen.during = () => { app.S.players = app.S.players.filter(p => p.id !== 'p2'); };
  await app.removePlayerAsked('p2');
  assert.equal(names(app), 'Ann,Cy');
  assert.equal(app.__calls.saveState, 0);
  assert.deepEqual(seen.toasts, []);
});

test('a tap for a player who is not there asks nothing', async t => {
  const { app, seen } = lobby();
  t.after(seen.restore);
  await app.removePlayerAsked('nobody');
  assert.equal(seen.asked.length, 0);
  assert.equal(names(app), 'Ann,Bo,Cy');
});
