const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "New Tournament" in a pool writes an empty draft with the NEXT draft number (ds.epoch). The number is what lets
 * the other phones tell "the draft was wiped" from "an older copy of the draft arrived": with the same or a lower
 * number, a phone still holding picks of the old draft would put them back over the empty one. The tests of
 * resetAll() looked at players and `started` only; the number, the position and `complete` of what is written
 * were read by no test. */
let pagesLoaded = false;
function resetApp(ds) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const calls = { reload: 0, update: 0, written: null };
  app.location = { reload() { calls.reload++; } };
  app.roomId = 'R';
  app.unsubRoom = () => {};
  app.stateKey = () => 'mm4_R';
  app.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  app.db = { collection: () => ({ doc: () => ({ update(data) { calls.update++; calls.written = JSON.parse(data.state); return Promise.resolve(); } }) }) };
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: ['t1'] }, { id: 'b', name: 'Bob', teamIds: ['t2'] }];
  app.S.teams = [{ id: 't1', name: 'T1', seed: 1, region: 'South' }, { id: 't2', name: 'T2', seed: 2, region: 'South' }];
  app.S.ds = ds;
  return { app, calls };
}

test('New Tournament in a pool writes an empty draft with the next draft number', async () => {
  const { app, calls } = resetApp({ order: ['a', 'b'], cp: 2, started: true, complete: true, epoch: 4 });
  await app.resetAll();
  assert.equal(calls.update, 1);
  assert.deepEqual(calls.written.ds, { order: [], cp: 0, started: false, complete: false, epoch: 5 });
  assert.deepEqual(calls.written.players, []);
  assert.deepEqual(calls.written.teams, []);
  assert.equal(calls.reload, 1);
});

test('a pool whose draft has no number yet (saved by an older build) gets number 1', async () => {
  const { app, calls } = resetApp({ order: ['a', 'b'], cp: 1, started: true, complete: false });
  await app.resetAll();
  assert.deepEqual(calls.written.ds, { order: [], cp: 0, started: false, complete: false, epoch: 1 });
});

test('a draft at number 0 counts as "no number": the new one is 1', async () => {
  const { app, calls } = resetApp({ order: [], cp: 0, started: false, complete: false, epoch: 0 });
  await app.resetAll();
  assert.equal(calls.written.ds.epoch, 1);
});

test('two New Tournaments one after the other count up one at a time', async () => {
  const first = resetApp({ order: ['a', 'b'], cp: 2, started: true, complete: true, epoch: 1 });
  await first.app.resetAll();
  assert.equal(first.calls.written.ds.epoch, 2);
  const second = resetApp(first.calls.written.ds);
  await second.app.resetAll();
  assert.equal(second.calls.written.ds.epoch, 3);
});
