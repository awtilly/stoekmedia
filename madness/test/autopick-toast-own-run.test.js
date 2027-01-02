const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The auto-pick is a transaction, and Firestore runs a transaction's function again when its save was refused
 * because the room changed under it. The usual reason on draft night: the player picked by hand in the same second.
 * The first run had chosen a team and kept its name for the "Auto-picked: …" message; the second run found the
 * clock moved on and stood down, and the message about the team nobody got was shown anyway. */
let pagesLoaded = false;
function autoApp() {
  const ds = { order: ['p1', 'p2', 'p2', 'p1'], cp: 0, started: true, complete: false, pickDeadline: { seconds: 1000, nanoseconds: 0 }, timerDuration: 60, timerPaused: false };
  const app = createApp({ phase: 'live', ds });
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.updateAppBadge = () => {};
  app.roomId = 'room1';
  app.getMyPlayerId = () => 'p1';
  vm.runInThisContext('adminUnlocked = false');
  const toasts = [];
  app.showToast = m => toasts.push(m);
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' }, Timestamp: { fromDate: d => ({ seconds: Math.floor(d.getTime() / 1000), nanoseconds: 0 }) } } };
  const teams = [1, 2, 3, 4].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  const players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bob', teamIds: [] }];
  const srv = { state: JSON.stringify({ players, teams, ds }), writes: 0 };
  return { app, toasts, srv, room: () => JSON.parse(srv.state) };
}
function tx(srv, land) {
  return { get: async () => ({ exists: true, data: () => ({ state: srv.state }) }), update: (ref, data) => { if (land) { srv.writes++; srv.state = data.state; } } };
}
const coll = () => ({ doc: () => ({}) });

test('an auto-pick refused because the player picked by hand does not announce a team', async () => {
  const { app, toasts, srv, room } = autoApp();
  app.db = {
    collection: coll,
    runTransaction: async fn => {
      await fn(tx(srv, false)); // refused: the room changed under it
      const r = room(); r.players[0].teamIds.push('k3'); r.ds.cp = 1; r.ds.pickDeadline = { seconds: 2000, nanoseconds: 0 };
      srv.state = JSON.stringify(r);
      return fn(tx(srv, true));
    }
  };
  await app.autoPickHighestSeed(1000);
  assert.equal(srv.writes, 0, 'the second run stands down');
  assert.deepEqual(room().players.map(p => p.teamIds), [['k3'], []]);
  assert.deepEqual(toasts, [], 'not "Auto-picked: T1": Ann has T3, and T1 is still free');
});

test('an auto-pick that lands on the second run names the team that run chose', async () => {
  const { app, toasts, srv, room } = autoApp();
  app.db = {
    collection: coll,
    runTransaction: async fn => {
      await fn(tx(srv, false)); // refused: somebody else got T1 in a way that left the clock alone (a roster edit)
      const r = room(); r.players[1].teamIds.push('k1'); srv.state = JSON.stringify(r);
      return fn(tx(srv, true));
    }
  };
  await app.autoPickHighestSeed(1000);
  assert.equal(srv.writes, 1);
  assert.deepEqual(room().players[0].teamIds, ['k2']);
  assert.deepEqual(toasts, ['Auto-picked: T2']);
});

test('an auto-pick that lands at once is announced as before', async () => {
  const { app, toasts, srv, room } = autoApp();
  app.db = { collection: coll, runTransaction: async fn => fn(tx(srv, true)) };
  await app.autoPickHighestSeed(1000);
  assert.deepEqual(room().players[0].teamIds, ['k1']);
  assert.deepEqual(toasts, ['Auto-picked: T1']);
});

test('an auto-pick whose answer was lost after it landed is still announced, once', async () => {
  const { app, toasts, srv, room } = autoApp();
  app.db = { collection: coll, runTransaction: async fn => { await fn(tx(srv, true)); return fn(tx(srv, true)); } };
  await app.autoPickHighestSeed(1000);
  assert.equal(srv.writes, 1, 'the second run finds the clock moved on');
  assert.deepEqual(room().players[0].teamIds, ['k1']);
  assert.deepEqual(toasts, ['Auto-picked: T1']);
});
