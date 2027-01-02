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

/* A save's confirmation notes the players it sent and wrote as "in the room, seen by this phone". When a room
 * update was shown while the save was on its way, only the ones still on the screen count: a player that update
 * took off the screen (removed on another phone) and the room has since been given back (a phone that was offline
 * wrote its old copy) is in the room without this phone having been shown them there. Noted as seen, the next
 * roster change from this phone would read "seen, not on my screen" as "removed here" and take them out of the
 * room. A line-by-line check found the change that drops this unnoticed. */
test('a player a room update took off the screen during a save is not noted as seen when the save lands with them', withTimers(async () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => { room.players.push(N('p2')); }));
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();                                      // the save (p1, p2, n1) is on its way
  r.deliver(r.elsewhere(room => { room.players = room.players.filter(p => p.id !== 'p2'); })); // p2 removed elsewhere, shown here
  assert.deepEqual(r.app.S.players.map(p => p.id).sort(), ['n1', 'p1'], 'p2 is off this screen, n1 stays');
  r.elsewhere(room => { room.players.push(N('p2')); }); // and put back by an offline phone's old copy: not shown here yet
  await r.finish(0);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1', 'p2']);
  assert.deepEqual(vm.runInThisContext('_lastSnapshotPlayerIds').slice().sort(), ['n1', 'p1'], 'p2 was never shown to this phone in the room as it is now');
  // the next roster change from this phone, before the room is shown again
  r.app.S.players = r.app.S.players.concat([N('n2')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.finish(1);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'n2', 'p1', 'p2'], 'p2 stays in the room');
}));

/* And with no room update in between, every player the save sent and wrote is noted, also one taken off this
 * screen after the save had built what it writes: that removal is this phone's own. (The removal lands either
 * way; what the changed line loses is the note.) */
test('with no room update in between, a player the save wrote is noted as seen although taken off this screen meanwhile', withTimers(async () => {
  const r = stampedRoom();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  r.txs[0].go(); await r.flush();                   // the save has read the room and built what it writes (p1, n1)
  r.app.S.players = r.app.S.players.filter(p => p.id !== 'n1'); // n1 is removed here before the save is confirmed
  r.app._debouncedFirestoreWrite();
  await r.finish(0);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1']);
  assert.deepEqual(vm.runInThisContext('_lastSnapshotPlayerIds').slice().sort(), ['n1', 'p1']);
  await r.fire();
  await r.finish(1);
  assert.deepEqual(r.server().players.map(p => p.id), ['p1']);
}));

/* The other half of the same moment: a player this save lists whom the room no longer has and this screen no
 * longer shows (removed on another phone, shown here while the save was waiting) is not written back, and the
 * player this save is adding still goes into the room with it. */
test('a save that drops a player removed elsewhere meanwhile still writes the player it adds', withTimers(async () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => { room.players.push(N('p2')); }));
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();                                      // the save (p1, p2, n1) is on its way
  r.deliver(r.elsewhere(room => { room.players = room.players.filter(p => p.id !== 'p2'); })); // p2 removed elsewhere, shown here
  await r.finish(0);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['n1', 'p1'], 'n1 is in the room, p2 is not back');
  r.deliver(r.now());
  assert.deepEqual(r.app.S.players.map(p => p.id).sort(), ['n1', 'p1']);
}));
