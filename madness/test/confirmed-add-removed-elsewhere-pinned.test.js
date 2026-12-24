const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Same hand-stepped fake server as roster-failed-add-handover.test.js (one transaction can be refused). */
function stampedRoom() {
  const app = createApp();
  const srv = { state: null, v: 0 };
  const txs = [];
  const flush = () => new Promise(r => setImmediate(r));
  const stamp = v => ({ seconds: 1000 + v, nanoseconds: 0 });
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' }, Timestamp: function () {} } };
  app.db = {
    // set: the plain write of the offline fallback, as if Firestore's queue had delivered it at once
    collection: () => ({ doc: id => ({ id, set: async data => { srv.state = data.state; srv.v++; } }) }),
    runTransaction: async fn => {
      const t = { go: null, fail: null, done: false, failed: false };
      txs.push(t);
      const gate = () => new Promise((r, no) => { t.go = r; t.fail = code => { t.failed = true; no(Object.assign(new Error('refused'), { code: code || 'permission-denied' })); }; });
      for (;;) {
        await gate();
        const read = srv.state, v = srv.v;
        let out = null;
        await fn({ get: async () => ({ exists: true, data: () => ({ state: read, updatedAt: stamp(v) }) }), set: (ref, data) => { out = data.state; } });
        await gate();
        if (srv.v !== v) continue;
        srv.state = out; srv.v++; t.done = true;
        return;
      }
    }
  };
  app.roomId = 'AAAA';
  app.showToast = () => {};
  vm.runInThisContext('_firestoreWriteTimer = null; _isRemoteUpdate = false; _lastSyncedState = null; _syncBase = null; _lastSnapshotPlayerIds = null; _syncedShared = null; _sharedAtSync = null; _queuedPlainWrites = {}; _writeRetries = 0;');
  vm.runInThisContext('_serverSeen = null; _recentSent = []; _snapshotSeq = 0; _writeSeq = 0; _keyWriteNo = {}; _inFlight = {}; _rosterInFlight = {}; _rosterGone = {}; _rosterAcked = {}; _rosterRemovedNo = {}; _rosterRemoving = {}; _knownAtExit = {}; _visitSaves = {}; _savesRunning = {}; _knownEver = []; _writeNoRoom = "AAAA"; _pendingBase = {}; _echoWriteNo = 0; _lastRoomDoc = null; _pickInFlight = false;');
  vm.runInThisContext('if(typeof _saveSends !== "undefined"){ _saveSends = {}; _saveBuilt = {}; _handedOver = {}; }');
  vm.runInThisContext('if(typeof _addLanded !== "undefined") _addLanded = {};');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  const now = () => ({ state: srv.state, v: srv.v });
  const deliver = snap => app._applyRoomSnapshot({ exists: true, data: () => ({ state: snap.state, updatedAt: stamp(snap.v) }), metadata: {} });
  const shared = JSON.parse(JSON.stringify(app.S));
  for (const k of app.eval('VIEW_LOCAL')) delete shared[k];
  shared.players = [{ id: 'p1', name: 'Ann', teamIds: [] }];
  shared.ub = true;
  shared.year = 2027;
  srv.state = JSON.stringify(shared);
  deliver(now()); // the snapshot this device joined with
  return {
    app, srv, txs, deliver, now, flush,
    server: () => JSON.parse(srv.state),
    finish: async i => { for (let n = 0; n < 8 && !txs[i].done; n++) { txs[i].go(); await flush(); } assert.equal(txs[i].done, true); },
    /** The transaction is refused (not a lost race: the save gives up). */
    refuse: async (i, code) => { txs[i].fail(code); await flush(); await flush(); },
    fire: async () => { mock.timers.tick(800); await flush(); },
    elsewhere: fn => { const r = JSON.parse(srv.state); fn(r); srv.state = JSON.stringify(r); srv.v++; return now(); },
    set: (k, v) => { app.S[k] = v; app._debouncedFirestoreWrite(); }
  };
}
const withTimers = fn => async () => { mock.timers.enable({ apis: ['setTimeout'] }); try { await fn(); } finally { mock.timers.reset(); } };
const N = id => ({ id, name: id, teamIds: [] });
const ids = list => list.map(p => p.id).sort();

/* This phone adds a player. Before the save is confirmed here, the room's next update arrives: another phone has
 * taken that player off again (and changed a setting). The player stays on this screen while the save is on its
 * way; when it is confirmed, the update is shown after all and the player goes. They are NOT marked as taken off
 * by this phone: when a third phone that was offline puts its old copy of the room back, with the player, this
 * phone shows them and leaves them in the room. */
const books = () => JSON.parse(vm.runInThisContext('JSON.stringify({ inFlight: _rosterInFlight, gone: _rosterGone, acked: _rosterAcked })'));

test('a confirmed add that a later update no longer has leaves the screen without being marked as taken off here', withTimers(async () => {
  const { app, finish, fire, flush, deliver, now, set, server, elsewhere, srv, txs } = stampedRoom();
  set('players', app.S.players.concat([N('n1')]));
  await fire();                                     // save 1 adds n1
  txs[0].go(); await flush();                       // it has read the room and built what it writes
  const later = JSON.parse(srv.state);              // the room two writes on: this save, then another phone's
  later.ub = false;
  deliver({ state: JSON.stringify(later), v: srv.v + 2 });
  assert.deepEqual(ids(app.S.players), ['n1', 'p1'], 'on their way: kept on this screen');
  await finish(0);                                  // save 1 is confirmed
  elsewhere(r => { r.players = r.players.filter(p => p.id !== 'n1'); r.ub = false; }); // (the fake server catches up with that update)
  assert.deepEqual(ids(app.S.players), ['p1'], 'the update is shown after all');
  assert.equal(app.S.ub, false);
  const b = books();
  assert.equal(b.inFlight.n1, undefined);
  assert.equal(b.gone.n1, undefined, 'taken off by another phone, not by this one');
  assert.equal(b.acked.n1, undefined);
  const back = elsewhere(r => { r.players.push(N('n1')); }); // a phone that was offline writes them back
  deliver(back);
  assert.deepEqual(ids(app.S.players), ['n1', 'p1'], 'shown again');
  for (let round = 0; round < 4; round++) {
    await fire();
    for (let k = 1; k < txs.length; k++) if (!txs[k].failed) await finish(k);
    deliver(now());
  }
  assert.deepEqual(ids(server().players), ['n1', 'p1'], 'and left in the room');
  assert.deepEqual(ids(app.S.players), ['n1', 'p1']);
}));

test('the control: without that update the confirmed add simply stays', withTimers(async () => {
  const { app, finish, fire, flush, deliver, now, set, server, txs } = stampedRoom();
  set('players', app.S.players.concat([N('n1')]));
  await fire();
  txs[0].go(); await flush();
  await finish(0);
  assert.equal(books().gone.n1, undefined);
  deliver(now());
  for (let round = 0; round < 3; round++) {
    await fire();
    for (let k = 1; k < txs.length; k++) if (!txs[k].failed) await finish(k);
    deliver(now());
  }
  assert.deepEqual(ids(server().players), ['n1', 'p1']);
  assert.deepEqual(ids(app.S.players), ['n1', 'p1']);
  assert.equal(books().inFlight.n1, undefined, 'no longer on their way once the echo is in');
}));

/* The mark "taken off here" never outlives the player being on this screen: the next update drops it instead of
 * answering with a removal. (State set by hand: the mark is made up, the update and the saves are the app's.) */
test('a player who is on this screen is not removed from the room because of an old taken-off mark', withTimers(async () => {
  const { app, finish, fire, deliver, now, server, elsewhere, txs } = stampedRoom();
  vm.runInThisContext('_rosterGone = { p1: 3 }');
  deliver(elsewhere(r => { r.ub = false; }));       // any update from another phone; p1 is in it and on this screen
  assert.equal(books().gone.p1, undefined, 'the mark is dropped');
  for (let round = 0; round < 3; round++) {
    await fire();
    for (let k = 0; k < txs.length; k++) if (!txs[k].failed) await finish(k);
    deliver(now());
  }
  assert.deepEqual(ids(server().players), ['p1'], 'still in the room');
  assert.deepEqual(ids(app.S.players), ['p1']);
  assert.equal(server().ub, false);
}));
