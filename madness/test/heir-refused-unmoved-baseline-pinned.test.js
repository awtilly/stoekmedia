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
const N = id => ({ id, name: id, teamIds: [] });
const ids = list => list.map(p => p.id).sort();
const run = code => vm.runInThisContext(code);
const baselineIds = () => ids(JSON.parse(run('_syncBase')).players);

/* A player's adding save is refused and the add is handed to the next save of this phone, which lists the player
 * as already sent. That save is refused as well, with nothing else having happened in between (no room update, no
 * later save). The baseline then goes back to that save's starting point, and the handed player is taken out of it:
 * still on this screen, not in the room as last seen, no other save adding them. So the retry adds the player, and
 * a room update that arrives before the retry keeps them on the screen like any new player.
 * No test reached these lines before (roster-failed-heir-baseline.test.js gets there by the other route, where a
 * later save or a room update has moved the baseline meanwhile). */
const bothRefused = async r => {
  r.set('players', r.app.S.players.concat([N('n1')]));
  await r.fire();                                     // save 1 adds n1
  r.set('ub', false);
  await r.fire();                                     // save 2: a setting; its starting point lists n1
  assert.equal(r.txs.length, 2);
  await r.refuse(0);                                  // save 1 is refused: n1 is handed to save 2
  await r.refuse(1);                                  // save 2 is refused as well, nothing in between
};

test('the heir of a failed add is refused with nothing in between: the player leaves the baseline', withTimers(async () => {
  const r = stampedRoom();
  await bothRefused(r);
  assert.deepEqual(ids(r.app.S.players), ['n1', 'p1'], 'still on this screen');
  assert.deepEqual(baselineIds(), ['p1'], 'not counted as sent');
  assert.deepEqual(ids(run('_syncedShared').players), ['p1']);
}));

test('the retry then adds the player, and the setting', withTimers(async () => {
  const r = stampedRoom();
  await bothRefused(r);
  await r.fire();                                     // the retry
  for (let i = 2; i < r.txs.length; i++) await r.finish(i);
  r.deliver(r.now());
  assert.deepEqual(ids(r.server().players), ['n1', 'p1']);
  assert.equal(r.server().ub, false);
  assert.deepEqual(ids(r.app.S.players), ['n1', 'p1']);
}));

test('a room update before the retry keeps the player on this screen, and the retry still adds them', withTimers(async () => {
  const r = stampedRoom();
  await bothRefused(r);
  r.deliver(r.elsewhere(room => { room.year = 2031; }));
  assert.deepEqual(ids(r.app.S.players), ['n1', 'p1']);
  await r.fire();
  for (let i = 2; i < r.txs.length; i++) await r.finish(i);
  r.deliver(r.now());
  assert.deepEqual(ids(r.server().players), ['n1', 'p1']);
  assert.equal(r.server().year, 2031);
  assert.deepEqual(ids(r.app.S.players), ['n1', 'p1']);
}));

test('a player this phone did not hand on stays in the baseline', withTimers(async () => {
  const r = stampedRoom();
  r.set('ub', false);
  await r.fire();
  await r.refuse(0);                                  // a setting save, refused; nobody was being added
  assert.deepEqual(baselineIds(), ['p1']);
  assert.deepEqual(ids(run('_syncedShared').players), ['p1']);
}));

test('a handed player taken off this screen before the heir is refused is not taken out of the baseline, and stays off', withTimers(async () => {
  const r = stampedRoom();
  r.set('players', r.app.S.players.concat([N('n1')]));
  await r.fire();                                     // save 1 adds n1
  r.set('ub', false);
  await r.fire();                                     // save 2 lists n1
  await r.refuse(0);                                  // n1 is handed to save 2
  r.set('players', r.app.S.players.filter(p => p.id !== 'n1'));
  await r.refuse(1);
  assert.deepEqual(baselineIds(), ['n1', 'p1'], 'the starting point as it was');
  await r.fire();
  for (let i = 2; i < r.txs.length; i++) await r.finish(i);
  r.deliver(r.now());
  assert.deepEqual(ids(r.server().players), ['p1']);
  assert.deepEqual(ids(r.app.S.players), ['p1']);
}));
