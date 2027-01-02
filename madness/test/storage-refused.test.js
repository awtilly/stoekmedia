const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A browser set to block all site data (Safari: "Block All Cookies") refuses every use of localStorage with an
 * error. The app runs without a saved copy then, but two buttons stopped half way at the error:
 * "Lock" in Settings locked the pool and never redrew the page, and "New Tournament" emptied the room for everybody
 * and then never reloaded, so the phone that asked stayed on the old tournament. */
let pagesLoaded = false;
function refusedApp(room) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { reload: 0, render: 0, written: [], refused: 0 };
  const refuse = () => { calls.refused++; const e = new Error('The operation is insecure.'); e.name = 'SecurityError'; throw e; };
  app.localStorage = { getItem: refuse, setItem: refuse, removeItem: refuse };
  app.location = { reload() { calls.reload++; } };
  app.roomId = room;
  app.unsubRoom = () => {};
  app.stateKey = () => (app.roomId ? 'mm4_state_' + app.roomId : 'mm4');
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.render = () => { calls.render++; };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  app.db = { collection: () => ({ doc: id => ({ update() { calls.written.push(id); return Promise.resolve(); } }) }) };
  return { app, calls };
}

test('storage refused: New Tournament in a room still reloads this phone after emptying the room', async () => {
  const { app, calls } = refusedApp('POOLA');
  await app.resetAll();
  assert.deepEqual(calls.written, ['POOLA'], 'the reset reached the room');
  assert.ok(calls.refused > 0, 'the storage was asked and refused');
  assert.equal(calls.reload, 1, 'the phone that asked moves to the new tournament too');
});

test('storage refused: New Tournament in the offline pool still starts the page over', async () => {
  const { app, calls } = refusedApp(null);
  await app.resetAll();
  assert.deepEqual(calls.written, []);
  assert.equal(calls.reload, 1);
});

test('storage refused: Lock locks and redraws the page', () => {
  const { app, calls } = refusedApp('POOLA');
  vm.runInThisContext('adminUnlocked = true');
  assert.doesNotThrow(() => app.lockAdmin());
  assert.equal(vm.runInThisContext('adminUnlocked'), false);
  assert.equal(calls.render, 1, 'the Lock button gives way to Unlock');
});

test('storage working: New Tournament removes the pool\'s saved copy and seat, then reloads (unchanged)', async () => {
  const { app, calls } = refusedApp('POOLA');
  const removed = [];
  app.localStorage = { getItem() { return null; }, setItem() {}, removeItem(k) { removed.push(k); } };
  await app.resetAll();
  assert.deepEqual(removed.sort(), ['mm4_me_POOLA', 'mm4_state_POOLA']);
  assert.equal(calls.reload, 1);
});
