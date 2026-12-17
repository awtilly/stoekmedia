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
        // t.rerun: the save is in the room, its confirmation is lost, and Firestore runs the function again later
        if (t.rerun) { t.rerun = false; await new Promise(r => { t.ack = r; }); t.done = false; continue; }
        // t.hold: the save is in the room, its confirmation reaches the phone only at t.release()
        if (t.hold) await new Promise(r => { t.release = r; });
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
  vm.runInThisContext('_scoreChecks = 0; _bracketGivenUp = false; _roomShowOwed = false;');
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

/* Firestore can run a save again after an earlier run of it has landed. The second run then finds its own add in
 * the room and notes it as known; that note is added to the players the save already knew, it does not replace
 * them. Replaced, a player removed on another phone between the two runs read as "new on this phone" and was
 * written back into the room. A line-by-line check found that change unnoticed. */
test('a save run again after it landed does not bring back a player removed elsewhere between the runs', withTimers(async () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => { room.players.push(N('p2')); }));
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  r.txs[0].rerun = true;                               // lands, the confirmation is lost, Firestore runs it again
  for (let n = 0; n < 8 && !r.txs[0].done; n++) { r.txs[0].go(); await r.flush(); }
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1', 'p2']);
  r.elsewhere(room => { room.players = room.players.filter(p => p.id !== 'p2'); }); // p2 removed elsewhere, not shown here yet
  r.txs[0].ack(); await r.flush();
  await r.finish(0);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1'], 'p2 stays removed');
}));

/* A save can start before its visit has been shown the room at all (back into a pool, a change before the first
 * update): it then has no list of known players. It must still run to its end without an error, when the room is
 * shown while it waits, and when it lists a player an earlier save of this phone was seen to have put in the room.
 * (What such an early change does to the room is not the subject here.) */
const comeBack = app => {
  app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  app.connectToRoom('AAAA');
};

test('a save started before the room was shown does not fail when the room is shown while it waits', withTimers(async () => {
  const r = stampedRoom();
  comeBack(r.app);
  assert.equal(vm.runInThisContext('_lastSnapshotPlayerIds'), null);
  r.set('ub', false);
  await r.fire();
  r.deliver(r.now());                                  // the visit's first room update
  await r.finish(0);                                   // (finish checks that the save ended)
  await r.flush();
  assert.equal(r.txs.length, 1, 'one save, not a failed one and a retry');
}));

test('a save started before the room was shown does not fail over a player an earlier save was seen to add', withTimers(async () => {
  const r = stampedRoom();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  r.txs[0].rerun = true;                               // lands, the confirmation is lost, Firestore runs it again
  for (let n = 0; n < 8 && !r.txs[0].done; n++) { r.txs[0].go(); await r.flush(); }
  r.txs[0].ack(); await r.flush();
  await r.finish(0);                                   // the second run reads the room with n1 in it
  assert.deepEqual(Object.keys(vm.runInThisContext('_addLanded')), ['n1']);
  comeBack(r.app);                                     // Home and back into the same pool: nothing shown yet
  assert.equal(vm.runInThisContext('_lastSnapshotPlayerIds'), null);
  r.set('ub', false);
  await r.fire();
  assert.equal(r.txs.length, 2);
  await r.finish(1);
  await r.flush();
  assert.equal(r.txs.length, 2, 'no retry');
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1']);
}));
