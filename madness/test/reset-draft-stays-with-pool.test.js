const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Reset Draft is a transaction, and Firestore runs a transaction's function again when the room changed under it.
 * The function looked up the pool on screen each time: a second run after Home and another pool emptied that other
 * pool's rosters. The stand-in runs the function twice and lets the test open another pool in between. */
let pagesLoaded = false;
function draftApp(rooms, between) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_resetInFlight = false');
  const calls = { toasts: [], written: {}, runs: 0 };
  app.roomId = 'POOLA';
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.render = () => {};
  app.stopDraftClock = () => {};
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const tx = {
    get: async ref => ({ exists: !!rooms[ref.id], data: () => ({ state: JSON.stringify(rooms[ref.id]) }) }),
    update: (ref, data) => { calls.written[ref.id] = JSON.parse(data.state); }
  };
  app.db = {
    runTransaction: async fn => {
      calls.runs++;
      await fn({ get: tx.get, update() {} }); // this run's commit is refused: somebody else wrote to the room
      if (between) between(app);
      calls.runs++;
      return fn(tx);
    },
    collection: () => ({ doc: id => ({ id }) })
  };
  return { app, calls };
}
const running = () => ({
  players: [{ id: 'a', name: 'Ann', teamIds: ['t1'] }, { id: 'b', name: 'Bob', teamIds: ['t2'] }],
  teams: ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id, seed: i + 1, region: 'South' })),
  ds: { order: ['a', 'b', 'b', 'a'], cp: 2, started: true, complete: false, epoch: 1 }
});

test('Reset Draft: a second run after another pool was opened leaves that pool\'s draft alone', async () => {
  const { app, calls } = draftApp({ POOLA: running(), POOLB: running() }, app => { app.roomId = 'POOLB'; Object.assign(app.S, running()); });
  Object.assign(app.S, running());
  await app.resetDraft();
  assert.equal(calls.runs, 2);
  assert.deepEqual(Object.keys(calls.written), [], 'nothing written to either pool');
  assert.ok(calls.toasts.some(t => /left that pool/.test(t)), 'the person is told: ' + calls.toasts.join(' | '));
  assert.equal(vm.runInThisContext('_resetInFlight'), false, 'the next reset is not blocked');
});

test('Reset Draft: the pool stayed open, the second run resets it as before', async () => {
  const { app, calls } = draftApp({ POOLA: running(), POOLB: running() });
  Object.assign(app.S, running());
  await app.resetDraft();
  assert.deepEqual(Object.keys(calls.written), ['POOLA']);
  assert.equal(calls.written.POOLA.ds.started, false);
  assert.deepEqual(calls.written.POOLA.players.map(p => p.teamIds.length), [0, 0]);
});

test('Reset Draft: Home tapped and no pool opened, the second run writes nothing', async () => {
  const { app, calls } = draftApp({ POOLA: running() }, app => { app.roomId = null; });
  Object.assign(app.S, running());
  await app.resetDraft();
  assert.deepEqual(Object.keys(calls.written), []);
});
