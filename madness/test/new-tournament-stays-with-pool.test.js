const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "New Tournament" waits up to five seconds for the reset to reach the server, with the page still usable. It then
 * removed the saved copy of "the pool on screen": after a tap on Home in those seconds that is the offline pool
 * (which is saved nowhere else), and after opening another pool it is that pool's copy and who you are in it. */
let pagesLoaded = false;
function resetApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { reload: 0, removed: [], written: [] };
  let settle;
  app.location = { reload() { calls.reload++; } };
  app.roomId = 'POOLA';
  app.unsubRoom = () => {};
  app.stateKey = () => (app.roomId ? 'mm4_state_' + app.roomId : 'mm4');
  app.localStorage = { getItem() { return null; }, setItem() {}, removeItem(k) { calls.removed.push(k); } };
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  app.db = { collection: () => ({ doc: id => ({ update() { calls.written.push(id); return new Promise(r => { settle = r; }); } }) }) };
  return { app, calls, settle: () => settle() };
}
const tick = () => new Promise(r => setImmediate(r));

test('Home tapped while New Tournament waits for the server: the offline pool\'s saved copy stays', async () => {
  const { app, calls, settle } = resetApp();
  const done = app.resetAll();
  await tick();
  app.roomId = null; // goHome()
  settle();
  await done;
  assert.deepEqual(calls.written, ['POOLA']);
  assert.deepEqual(calls.removed.sort(), ['mm4_me_POOLA', 'mm4_state_POOLA'], 'not "mm4", the offline pool');
  assert.equal(calls.reload, 1);
});

test('another pool opened while New Tournament waits: that pool\'s copy and seat stay', async () => {
  const { app, calls, settle } = resetApp();
  const done = app.resetAll();
  await tick();
  app.roomId = 'POOLB';
  settle();
  await done;
  assert.deepEqual(calls.removed.sort(), ['mm4_me_POOLA', 'mm4_state_POOLA']);
});

test('nothing in between: the pool\'s own copy and seat are removed, as before', async () => {
  const { app, calls, settle } = resetApp();
  const done = app.resetAll();
  await tick();
  settle();
  await done;
  assert.deepEqual(calls.removed.sort(), ['mm4_me_POOLA', 'mm4_state_POOLA']);
  assert.equal(calls.reload, 1);
});

test('the offline pool: its copy is removed and the page reloads, as before', async () => {
  const { app, calls } = resetApp();
  app.roomId = null;
  await app.resetAll();
  assert.deepEqual(calls.written, []);
  assert.deepEqual(calls.removed, ['mm4']);
  assert.equal(calls.reload, 1);
});
