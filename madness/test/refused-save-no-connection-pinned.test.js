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
  vm.runInThisContext('_scoreChecks = 0; _bracketByHand = 0; _bracketGivenUp = false; _roomShowOwed = false;');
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

/* What a save does when it is refused for want of a connection. Three signs count as "no connection": the two
 * answers Firestore gives for it ('unavailable', 'failed-precondition') and the browser saying it is offline,
 * whatever the answer. Inside the visit the phone's copy then goes to the offline queue; a scored-finals-only save
 * whose visit is over is run again by itself instead: 2 s, 4 s, ... and never more than two minutes apart.
 * A line-by-line check found these lines unnoticed for the second answer, the browser's own sign and the waits. */

/** A room with the sixteen South teams (S1 ... S16) and an empty bracket, shown to this phone. */
const bracketRoom = () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => {
    room.teams = Array.from({ length: 16 }, (_, i) => ({ id: 'S' + (i + 1), name: 'S' + (i + 1), seed: i + 1, region: 'South', ncaaId: 'n' + (i + 1) }));
    room.bracket = { South: Array(15).fill(null), East: Array(15).fill(null), Midwest: Array(15).fill(null), West: Array(15).fill(null), ff: Array(3).fill(null) };
    room.games = [];
  }));
  return r;
};
/** A final scored on this phone: the slot is filled, the games list rebuilt, the save started. */
const fill = (r, gi, id) => { r.app.S.bracket.South[gi] = id; r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); };
/** Home and straight back into the same room: a new visit. The plain write of the offline queue still reaches the fake server. */
const comeBack = r => {
  r.app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {}, set: async data => { r.srv.state = data.state; r.srv.v++; } }) });
  r.app.connectToRoom('AAAA');
};

test('in the room: a save refused with "failed-precondition" goes to the offline queue', withTimers(async () => {
  const r = stampedRoom();
  r.set('ub', false);
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'failed-precondition');
  assert.equal(r.srv.v, before + 1, 'queued');
  assert.equal(r.server().ub, false);
}));

test('in the room: the browser went offline during the save, any refusal goes to the offline queue', withTimers(async () => {
  const r = stampedRoom();
  r.set('ub', false);
  await r.fire();
  globalThis.navigator.onLine = false;                // the connection goes while the save is on its way
  const before = r.srv.v;
  await r.refuse(0, 'cancelled');
  assert.equal(r.srv.v, before + 1, 'queued');
  assert.equal(r.server().ub, false);
}));

test('in the room and connected: a save refused for another reason is not queued', withTimers(async () => {
  const r = stampedRoom();
  r.set('ub', false);
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'cancelled');
  assert.equal(r.srv.v, before, 'nothing written');
  assert.equal(r.server().ub, true);
}));

test('visit over: a finals-only save refused with "failed-precondition" is run again, not queued', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  comeBack(r);
  const before = r.srv.v;
  await r.refuse(0, 'failed-precondition');
  assert.equal(r.srv.v, before, 'nothing written');
  mock.timers.tick(2000); await r.flush();
  assert.equal(r.txs.length, 2, 'run again 2 s later');
  await r.finish(1);
  assert.equal(r.server().bracket.South[0], 'S1');
}));

test('visit over: the browser went offline during a finals-only save, it is run again, not queued', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  comeBack(r);
  globalThis.navigator.onLine = false;
  const before = r.srv.v;
  await r.refuse(0, 'cancelled');
  assert.equal(r.srv.v, before, 'nothing written');
  mock.timers.tick(2000); await r.flush();
  assert.equal(r.txs.length, 2, 'run again 2 s later');
  globalThis.navigator.onLine = true;
  await r.finish(1);
  assert.equal(r.server().bracket.South[0], 'S1');
}));

test('visit over: the waits grow by 2 s a try and stop growing at two minutes', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  comeBack(r);
  const before = r.srv.v;
  for (let n = 1; n <= 62; n++) {
    await r.refuse(n - 1, 'unavailable');
    const wait = Math.min(120000, 2000 * n);
    mock.timers.tick(wait - 1); await r.flush();
    assert.equal(r.txs.length, n, 'try ' + (n + 1) + ' not before ' + wait + ' ms');
    mock.timers.tick(1); await r.flush();
    assert.equal(r.txs.length, n + 1, 'try ' + (n + 1) + ' at ' + wait + ' ms');
  }
  assert.equal(r.srv.v, before, 'never the whole copy');
  await r.finish(62);
  assert.equal(r.server().bracket.South[0], 'S1', 'and it lands once the connection is back');
}));
