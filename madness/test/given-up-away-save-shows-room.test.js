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

/** The phone goes Home and comes straight back into the same room: a new visit, same screen copy. */
const comeBack = app => {
  app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  app.connectToRoom('AAAA');
};

/* A setting is changed, its save is on its way, the phone goes Home and comes back. The new visit keeps the setting
 * on the screen while that save runs. The save is refused: it belongs to the earlier visit, so nothing sends the
 * setting again. The screen must not go on showing a value the room never got. */
test('a refused save of an earlier visit does not leave its setting on the screen', withTimers(async () => {
  const { app, refuse, fire, deliver, now, set, server } = stampedRoom();
  set('ub', false);
  await fire();                                     // the save is on its way
  comeBack(app);
  deliver(now());                                   // the new visit is shown the room (ub still true there)
  await refuse(0);                                  // the save is refused
  await fire();
  assert.equal(server().ub, true, 'the room never got the change');
  assert.equal(app.S.ub, true, 'and the screen shows the room');
}));

/* A different setting changed in the NEW visit and still waiting is kept, and saved. */
test('... and an edit of the new visit that is still waiting is kept and saved', withTimers(async () => {
  const { app, refuse, finish, fire, deliver, now, set, server, txs } = stampedRoom();
  set('ub', false);
  await fire();
  comeBack(app);
  deliver(now());
  set('year', 2031);                                // an edit of the new visit, waiting
  await refuse(0);
  await fire();
  for (let i = 1; i < txs.length; i++) await finish(i);
  deliver(now());
  assert.equal(server().year, 2031);
  assert.equal(app.S.year, 2031);
  assert.equal(app.S.ub, server().ub, 'the screen and the room agree on the refused setting');
}));

/* While the phone is still in the visit the save was made in, nothing changes: the edit stays and is tried again. */
test('a refused save of the CURRENT visit still keeps its edit on the screen and tries again', withTimers(async () => {
  const { app, refuse, finish, fire, deliver, now, set, server, txs } = stampedRoom();
  set('ub', false);
  await fire();
  await refuse(0);
  assert.equal(app.S.ub, false);
  await fire();
  for (let i = 1; i < txs.length; i++) await finish(i);
  deliver(now());
  assert.equal(server().ub, false);
  assert.equal(app.S.ub, false);
}));
