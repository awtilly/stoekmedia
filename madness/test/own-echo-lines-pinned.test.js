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

/* A room update that is the exact text of this phone's last save (its "echo"), and the first lines of any other
 * update. A check that changes one operator or one number at a time found 24 changes to these lines that no test
 * noticed. The marks are set directly here and read back after one update. No app code changes. */
const get = expr => JSON.parse(vm.runInThisContext('JSON.stringify(' + expr + ')'));

test('the echo of save 5 settles what saves up to 5 carried, and nothing a later save carries', () => {
  const r = stampedRoom();
  r.app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, N('n3')]; // n3 is still on the screen, n1 was taken off again
  vm.runInThisContext('_echoWriteNo = 5; _rosterInFlight = { n1: 5, n2: 6, n3: 4 }; _rosterRemoving = { r0: 4, r1: 5, r2: 6 }; _rosterGone = {}; _lastSnapshotPlayerIds = ["p1", "n3"];');
  r.deliver(r.now()); // the same text and the same commit time as the update already shown
  assert.deepEqual(get('_rosterInFlight'), { n2: 6 }, 'the players of saves 4 and 5 are in the room; save 6 is still on its way');
  assert.deepEqual(get('_rosterRemoving'), { r2: 6 }, 'the same for removals');
  assert.deepEqual(get('_rosterGone'), { n1: 3 }, 'added by save 5 and taken off the screen since: answered with a removal; the one still on the screen is not');
  assert.deepEqual(get('_lastSnapshotPlayerIds'), ['p1', 'n3', 'n1'], 'both are known from here on, each listed once');
});

test('the echo of a save on a phone that has no list of known players yet starts the list', () => {
  const r = stampedRoom();
  r.app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, N('n1')];
  vm.runInThisContext('_echoWriteNo = 2; _rosterInFlight = { n1: 2 }; _rosterGone = {}; _lastSnapshotPlayerIds = null;');
  r.deliver(r.now());
  assert.deepEqual(get('_lastSnapshotPlayerIds'), ['n1']);
  assert.deepEqual(get('_rosterGone'), {}, 'still on the screen: nothing to answer');
});

test('with no save\'s echo waited for, the same text again settles nothing', () => {
  const r = stampedRoom();
  vm.runInThisContext('_echoWriteNo = 0; _rosterInFlight = { n1: 1 }; _rosterRemoving = { r1: 1 }; _rosterGone = {};');
  r.deliver(r.now());
  assert.deepEqual(get('_rosterInFlight'), { n1: 1 });
  assert.deepEqual(get('_rosterRemoving'), { r1: 1 });
  assert.deepEqual(get('_rosterGone'), {});
});

test('the same text with no earlier update noted is taken without a fault and notes none', () => {
  const r = stampedRoom();
  vm.runInThisContext('_lastRoomDoc = null; _echoWriteNo = 0;');
  r.deliver({ state: r.srv.state, v: 3 });
  assert.equal(get('_lastRoomDoc'), null);
});

test('the same text with a later commit time becomes the last update noted; with the same time it does not', () => {
  const r = stampedRoom();
  const at = () => vm.runInThisContext('_docAt(_lastRoomDoc.data()).s');
  assert.equal(at(), 1000);
  r.deliver({ state: r.srv.state, v: 0 });
  assert.equal(at(), 1000);
  r.deliver({ state: r.srv.state, v: 4 });
  assert.equal(at(), 1004);
});

test('a running save is noted as "in the room" only by its exact text stamped later than the room it read', () => {
  const r = stampedRoom();
  const snap = r.elsewhere(s => { s.ub = false; }); // commit time 1001
  globalThis.__json = snap.state;
  vm.runInThisContext('_saveWrote = { 8: { json: "another text", at: { s: 1000, n: 0 } }, 9: { json: globalThis.__json, at: { s: 1001, n: 0 } } }; _landedSeen = {};');
  delete globalThis.__json;
  r.deliver(snap);
  assert.deepEqual(get('_landedSeen'), {}, 'save 8: later, but another text; save 9: the text, but not later than the room it read');
  r.deliver({ state: snap.state, v: 2 });
  assert.deepEqual(get('_landedSeen'), { 9: snap.state }, 'the same text stamped later is save 9 in the room');
  vm.runInThisContext('_saveWrote = {}; _landedSeen = {};');
});

test('an update that is the room a sent save was built on is noted for that save only', () => {
  const r = stampedRoom();
  const snap = r.elsewhere(s => { s.year = 2028; });
  globalThis.__pre = snap.state;
  vm.runInThisContext('_inFlight = { ub: { v: "true", no: 3, sent: true, held: false, acked: false, pre: globalThis.__pre }, ' +
    'rp: { v: JSON.stringify(S.rp), no: 3, sent: false, held: false, acked: false, pre: globalThis.__pre } };');
  delete globalThis.__pre;
  r.deliver(snap);
  const seen = vm.runInThisContext('Object.keys(_inFlight).map(k => k + ":" + (_inFlight[k].sawPre === true))').join(' ');
  assert.equal(seen, 'ub:true rp:false', 'ub: sent, and built on exactly this room; rp: built on it too, but not sent yet');
  vm.runInThisContext('_inFlight = {};');
});

test('a player a refused save was adding: taken off the screen = answered with a removal; in the room and on the screen = known', () => {
  const r = stampedRoom();
  r.app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, N('b'), N('c')];
  vm.runInThisContext('_refusedAdds = { a: true, b: true, c: true, d: true }; _rosterInFlight = { d: 7 }; _rosterGone = {};');
  const snap = r.elsewhere(s => { s.players.push(N('b')); });
  r.deliver(snap);
  const left = get('_refusedAdds');
  assert.equal(get('_rosterGone').a, 3, 'a: not on the screen any more');
  assert.equal('a' in left, false);
  assert.equal('b' in left, false, 'b: in the room and on the screen');
  assert.deepEqual(left, { d: true }, 'd: another save of this phone is adding them now; c: dropped from the screen by this update, so no longer waited for');
  vm.runInThisContext('_refusedAdds = {}; _rosterInFlight = {}; _rosterGone = {};');
});
