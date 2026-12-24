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

/* Direct tests for the end of a confirmed save (60-rooms.js, "A player handed to this save after it had built its
 * roster without them"). Save 1 adds a player. Save 2, a setting only, lists the player and has already put
 * together what it writes (no roster) when save 1 is refused for good: the add is handed to save 2 all the same,
 * as the only running save that lists the player. Save 2 then lands without them. */
const books = () => JSON.parse(vm.runInThisContext('JSON.stringify({ inFlight: _rosterInFlight, handed: _handedOver, gone: _rosterGone, base: (JSON.parse(_syncBase || "{}").players || []).map(p => p.id) })'));
const handedAfterBuild = async room => {
  const { app, refuse, fire, flush, set, txs } = room;
  set('players', app.S.players.concat([N('n1')]));
  await fire();                                     // save 1 adds n1
  set('ub', false);
  await fire();                                     // save 2: a setting; it lists n1
  txs[1].go(); await flush();                       // save 2 has built what it writes: no roster
  await refuse(0);                                  // save 1 is refused for good
  assert.equal(books().inFlight.n1, 2, 'the add is handed to save 2');
  assert.equal(books().handed.n1, 2);
};
const settle = async (room, from) => {
  const { finish, fire, deliver, now, txs } = room;
  for (let round = 0; round < 4; round++) {
    await fire();
    for (let k = from; k < txs.length; k++) if (!txs[k].failed) await finish(k);
    deliver(now());
  }
};

test('a player handed to a save that had already built its roster is sent again when that save lands', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, server } = room;
  await handedAfterBuild(room);
  await finish(1);                                  // save 2 lands, without n1
  assert.deepEqual(ids(server().players), ['p1'], 'save 2 wrote no roster');
  const b = books();
  assert.equal(b.inFlight.n1, undefined, 'no longer on its way with save 2');
  assert.equal(b.gone.n1, undefined, 'still on this screen: not marked as taken off');
  assert.equal(b.base.includes('n1'), false, 'out of the baseline, so the next save adds them');
  await settle(room, 2);
  assert.deepEqual(ids(server().players), ['n1', 'p1'], 'a new save added them');
  assert.deepEqual(ids(app.S.players), ['n1', 'p1']);
  assert.equal(server().ub, false);
}));

test('the same, and the player is taken off this screen before that save lands: marked as taken off, not sent again', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, server } = room;
  await handedAfterBuild(room);
  app.S.players = app.S.players.filter(p => p.id !== 'n1'); // off this screen (the save of that tap has not started)
  const armed = vm.runInThisContext('_firestoreWriteTimer');
  await finish(1);                                  // save 2 lands, without n1
  const b = books();
  assert.equal(b.inFlight.n1, undefined);
  assert.equal(b.gone.n1, 3, 'an update that still brings them is answered with the removal');
  assert.equal(vm.runInThisContext('_firestoreWriteTimer'), armed, 'no save is armed for a player who is not here');
  await settle(room, 2);
  assert.deepEqual(ids(server().players), ['p1'], 'never in the room');
  assert.deepEqual(ids(app.S.players), ['p1']);
  assert.equal(server().ub, false);
}));
