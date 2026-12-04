const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Firestore runs a transaction's function again when the room was changed under it. Start Draft, a pick, Undo and
 * the auto-pick looked up the pool on screen inside that function, so a second run after the person had gone Home
 * and opened another pool wrote to that other pool. The stand-in below runs the function twice, the way the SDK does
 * after a refused commit, and lets the test open another pool between the two runs. */
let pagesLoaded = false;
function draftApp(rooms, between) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_pickInFlight = false');
  const calls = { toasts: [], written: {}, runs: 0 };
  app.roomId = 'POOLA';
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.render = () => {};
  app.updateAppBadge = () => {};
  app.replayDroppedSnapshot = () => {};
  app.scheduleAutoPickRetry = () => { calls.retry = true; };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const tx = {
    get: async ref => ({ exists: !!rooms[ref.id], data: () => ({ state: JSON.stringify(rooms[ref.id]) }) }),
    update: (ref, data) => { calls.written[ref.id] = JSON.parse(data.state); }
  };
  app.db = {
    // First run: its commit is refused (somebody else wrote to the room). Second run: what the SDK does next.
    runTransaction: async fn => {
      calls.runs++;
      await fn({ get: tx.get, update() {} });
      if (between) between(app);
      calls.runs++;
      return fn(tx);
    },
    collection: () => ({ doc: id => ({ id }) })
  };
  return { app, calls };
}

const players = () => [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
const teams = () => [1, 2, 3, 4].map(i => ({ id: 't' + i, name: 'T' + i, seed: i, region: 'South' }));
const lobby = () => ({ players: players(), teams: teams(), ds: { order: [], cp: 0, started: false, complete: false } });
const running = cp => ({
  players: [{ id: 'a', name: 'Ann', teamIds: cp > 0 ? ['t1'] : [] }, { id: 'b', name: 'Bob', teamIds: cp > 1 ? ['t2'] : [] }],
  teams: teams(),
  ds: { order: ['a', 'b', 'b', 'a'], cp, started: true, complete: false }
});
// Home, then the other pool: its state is on screen and it is the open room.
const openOther = state => app => { app.roomId = 'POOLB'; Object.assign(app.S, JSON.parse(JSON.stringify(state))); };
const LEFT = /left that pool/;
// adminUnlocked is a top-level let of the app, not a property of the harness object.
const unlock = () => vm.runInThisContext("adminUnlocked = true");

test('Start Draft: a second run after another pool was opened does not start that pool\'s draft', async () => {
  const { app, calls } = draftApp({ POOLA: lobby(), POOLB: lobby() }, openOther(lobby()));
  Object.assign(app.S, lobby());
  await app.startDraft();
  assert.equal(calls.runs, 2);
  assert.deepEqual(Object.keys(calls.written), [], 'nothing written to either pool');
  assert.ok(calls.toasts.some(t => LEFT.test(t)), 'the person is told: ' + calls.toasts.join(' | '));
});

test('Undo: a second run after another pool was opened does not take back that pool\'s last pick', async () => {
  const { app, calls } = draftApp({ POOLA: running(2), POOLB: running(2) }, openOther(running(2)));
  Object.assign(app.S, running(2));
  await app.undoDraft();
  assert.equal(calls.runs, 2);
  assert.deepEqual(Object.keys(calls.written), []);
});

test('a commissioner\'s pick: a second run after another pool was opened is not made in that pool', async () => {
  const { app, calls } = draftApp({ POOLA: running(1), POOLB: running(1) }, app => { openOther(running(1))(app); unlock(); });
  Object.assign(app.S, running(1));
  unlock();
  await app.pickTeam('t3');
  assert.equal(calls.runs, 2);
  assert.deepEqual(Object.keys(calls.written), []);
  assert.ok(calls.toasts.some(t => LEFT.test(t)), calls.toasts.join(' | '));
  assert.equal(vm.runInThisContext('_pickInFlight'), false, 'the next pick is not blocked');
});

test('auto-pick: a second run after another pool was opened does not pick there, and says nothing', async () => {
  const { app, calls } = draftApp({ POOLA: running(1), POOLB: running(1) }, app => { openOther(running(1))(app); unlock(); });
  Object.assign(app.S, running(1));
  unlock();
  await app.autoPickHighestSeed(null);
  assert.equal(calls.runs, 2);
  assert.deepEqual(Object.keys(calls.written), []);
  assert.deepEqual(calls.toasts, []);
});

test('the pool stayed open: the second run is written to it as before', async () => {
  for (const [name, state, run] of [
    ['start', lobby(), app => app.startDraft()],
    ['undo', running(2), app => app.undoDraft()],
    ['pick', running(1), app => { unlock(); return app.pickTeam('t3'); }],
    ['auto-pick', running(1), app => { unlock(); return app.autoPickHighestSeed(null); }]
  ]) {
    const { app, calls } = draftApp({ POOLA: state, POOLB: state });
    Object.assign(app.S, JSON.parse(JSON.stringify(state)));
    await run(app);
    assert.deepEqual(Object.keys(calls.written), ['POOLA'], name);
    assert.ok(!calls.toasts.some(t => LEFT.test(t)), name);
  }
});

test('Home tapped and no pool opened: the second run writes nothing', async () => {
  const { app, calls } = draftApp({ POOLA: running(2) }, app => { app.roomId = null; });
  Object.assign(app.S, running(2));
  await app.undoDraft();
  assert.deepEqual(Object.keys(calls.written), []);
});
