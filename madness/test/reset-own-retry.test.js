const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Reset Draft is a transaction, and Firestore runs a transaction's function again when the answer to the save did
 * not come back, even when the save had landed. The second run reset whatever it found: when the draft had been
 * started again in those seconds (the lobby was already on every screen), the new draft and its first picks were
 * wiped without a word. */
let pagesLoaded = false;
function resetApp(room, o) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_resetInFlight = false');
  const calls = { toasts: [], writes: 0 };
  app.roomId = 'POOLA';
  Object.assign(app.S, JSON.parse(JSON.stringify(room)));
  app.showToast = m => calls.toasts.push(m);
  app.requireAdmin = async () => true;
  app.appConfirm = async () => true;
  app.render = () => {};
  app.stopDraftClock = () => {};
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const srv = { state: JSON.stringify(room) };
  const tx = land => ({
    get: async () => ({ exists: true, data: () => ({ state: srv.state }) }),
    update: (ref, data) => { if (land) { calls.writes++; srv.state = data.state; } }
  });
  app.db = {
    runTransaction: async fn => {
      await fn(tx(!o.firstRefused));
      if (o.between) { const r = JSON.parse(srv.state); o.between(r); srv.state = JSON.stringify(r); }
      return fn(tx(true));
    },
    collection: () => ({ doc: id => ({ id }) })
  };
  return { app, calls, room: () => JSON.parse(srv.state) };
}
const running = () => ({
  players: [{ id: 'a', name: 'Ann', teamIds: ['t1'] }, { id: 'b', name: 'Bob', teamIds: ['t2'] }],
  teams: ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id, seed: i + 1, region: 'South' })),
  ds: { order: ['a', 'b', 'b', 'a'], cp: 2, started: true, complete: false, epoch: 1 }
});
// What Start Draft and one pick do to the room.
const startedAgain = r => { r.ds = { order: ['a', 'b', 'b', 'a'], cp: 1, started: true, complete: false, epoch: r.ds.epoch + 1 }; r.players[0].teamIds = ['t3']; };

test('a reset whose answer was lost does not reset the draft that was started again meanwhile', async () => {
  const { app, calls, room } = resetApp(running(), { between: startedAgain });
  await app.resetDraft();
  assert.equal(calls.writes, 1, 'the reset was written once');
  assert.equal(room().ds.started, true, 'the new draft is still running');
  assert.deepEqual(room().players.map(p => p.teamIds), [['t3'], []], 'and its first pick is still there');
  assert.match(calls.toasts.join('|'), /changed while it was being reset/);
});

test('a reset whose answer was lost, with nothing in between, is written once and says nothing', async () => {
  const { app, calls, room } = resetApp(running(), {});
  await app.resetDraft();
  assert.equal(calls.writes, 1);
  assert.equal(room().ds.started, false);
  assert.equal(room().ds.epoch, 2, 'not numbered a second time');
  assert.deepEqual(calls.toasts, []);
});

test('a reset refused because an Undo landed first is still made on the second run', async () => {
  const undo = r => { r.ds.cp--; r.ds.epoch++; r.players[1].teamIds.pop(); };
  const { app, calls, room } = resetApp(running(), { firstRefused: true, between: undo });
  await app.resetDraft();
  assert.equal(calls.writes, 1);
  assert.equal(room().ds.started, false, 'the reset wins over the Undo, as before');
  assert.deepEqual(room().players.map(p => p.teamIds), [[], []]);
  assert.deepEqual(calls.toasts, []);
});

test('a reset refused because a pick landed first is still made on the second run', async () => {
  const pick = r => { r.ds.cp++; r.players[1].teamIds.push('t3'); };
  const { app, calls, room } = resetApp(running(), { firstRefused: true, between: pick });
  await app.resetDraft();
  assert.equal(calls.writes, 1);
  assert.equal(room().ds.started, false);
  assert.deepEqual(room().players.map(p => p.teamIds), [[], []]);
  assert.deepEqual(calls.toasts, []);
});

test('a single run is unchanged', async () => {
  const { app, calls, room } = resetApp(running(), {});
  app.db.runTransaction = async fn => fn({ get: async () => ({ exists: true, data: () => ({ state: JSON.stringify(running()) }) }), update: () => { calls.writes++; } });
  await app.resetDraft();
  assert.equal(calls.writes, 1);
  assert.deepEqual(calls.toasts, []);
  assert.equal(room().ds.started, true, '(the stand-in of this test keeps nothing)');
});
