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
  shared.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bob', teamIds: [] }];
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

const settle = async ({ fire, finish, deliver, now, txs }, from) => {
  for (let round = 0; round < 4; round++) {
    await fire();
    for (let i = from; i < txs.length; i++) if (!txs[i].failed) await finish(i);
    deliver(now());
  }
};

/* Another phone removes p1. The update arrives while a roster edit of this phone (p2 taken off) is waiting, so p1
 * stays on this screen until the save. That save does not find p1 in its baseline; it is not ADDING p1 all the same:
 * this phone knows p1 from the room, and the save's own merge leaves a known player the room no longer has out.
 * Counted as an add, p1 was waited for; when the save was refused, the wait went to another running save that
 * merely listed p1. */
test('a known player another phone removed is not waited for as an add of the next save (that save refused)', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, refuse, fire, deliver, elsewhere, now, set, server } = room;
  set('ub', false);
  await fire();                                     // save 1: a setting, stays on its way; it lists p1 and p2
  set('players', app.S.players.filter(p => p.id !== 'p2')); // p2 is taken off here: a roster edit, waiting
  deliver(elsewhere(r => { r.players = r.players.filter(p => p.id !== 'p1'); })); // another phone removed p1
  await fire();                                     // save 2: the removal of p2
  await refuse(1);                                  // ... is refused
  await finish(0);                                  // save 1 lands
  deliver(now());
  await settle(room, 2);
  assert.deepEqual(ids(server().players), [], 'both removals are in the room');
  assert.deepEqual(ids(app.S.players), [], 'and this screen shows the room');
  assert.equal(server().ub, false);
}));

/** The phone goes Home and comes straight back into the same room: a new visit, same screen copy. */
const comeBack = app => {
  app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  app.connectToRoom('AAAA');
};

/* The same, and the other running save is one of an EARLIER visit (Home and back while it was on its way): its
 * confirmation no longer touches this visit's screen, so nothing ended the wait and p1 stayed on this screen. */
test('a known player another phone removed is not left waiting on a save of an earlier visit', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, refuse, fire, deliver, elsewhere, now, set, server } = room;
  set('ub', false);
  await fire();                                     // save 1: a setting, stays on its way; it lists p1 and p2
  comeBack(app);
  deliver(now());                                   // the new visit is shown the room
  set('players', app.S.players.filter(p => p.id !== 'p2')); // p2 is taken off here: a roster edit, waiting
  deliver(elsewhere(r => { r.players = r.players.filter(p => p.id !== 'p1'); })); // another phone removed p1
  await fire();                                     // save 2: the removal of p2
  await refuse(1);                                  // ... is refused
  await finish(0);                                  // the earlier visit's save lands
  deliver(now());
  await settle(room, 2);
  assert.deepEqual(ids(server().players), [], 'both removals are in the room');
  assert.deepEqual(ids(app.S.players), [], 'and this screen shows the room');
}));

/* The same without a refusal: the save lands, and the screen follows the room. */
test('a known player another phone removed leaves this screen once the waiting roster edit is saved', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, fire, deliver, elsewhere, now, set, server } = room;
  set('players', app.S.players.filter(p => p.id !== 'p2'));
  deliver(elsewhere(r => { r.players = r.players.filter(p => p.id !== 'p1'); }));
  await fire();
  await finish(0);
  deliver(now());
  await settle(room, 1);
  assert.deepEqual(ids(server().players), []);
  assert.deepEqual(ids(app.S.players), []);
}));

/* The other phone removed BOTH players, so the save of this phone's roster edit finds the room already as it would
 * leave it. p1 (kept on this screen through the update) must not stay here as a player "being added". */
test('a known player another phone removed leaves this screen when the waiting roster edit has nothing left to save', withTimers(async () => {
  const room = stampedRoom();
  const { app, fire, deliver, elsewhere, now, set, server, txs } = room;
  set('players', app.S.players.filter(p => p.id !== 'p2'));
  deliver(elsewhere(r => { r.players = []; }));
  for (let round = 0; round < 4; round++) {
    await fire();
    for (let i = 0; i < txs.length; i++) { for (let n = 0; n < 8 && !txs[i].done; n++) { txs[i].go(); await room.flush(); } }
    deliver(now());
  }
  assert.deepEqual(ids(server().players), []);
  assert.deepEqual(ids(app.S.players), [], 'this screen shows the room');
}));

/* The same after a refused try of that save, with a save of an earlier visit still on its way. THE test of this
 * change: without it p1 stays on this screen (and the next test then fails too, on the state this one leaves). */
test('a known player another phone removed leaves this screen after a refused try, a save of an earlier visit still running', withTimers(async () => {
  const room = stampedRoom();
  const { app, refuse, fire, deliver, elsewhere, now, set, server, txs } = room;
  set('ub', false);
  await fire();                                     // save 1: a setting, on its way for the whole test
  comeBack(app);
  deliver(now());
  set('players', app.S.players.filter(p => p.id !== 'p2'));
  deliver(elsewhere(r => { r.players = r.players.filter(p => p.id !== 'p1'); })); // p1 removed elsewhere
  await fire();                                     // save 2: the removal of p2 (p1 is on this screen)
  await refuse(1);                                  // refused
  deliver(elsewhere(r => { r.players = []; }));     // p2 removed elsewhere as well
  for (let round = 0; round < 4; round++) {
    await fire();
    for (let i = 2; i < txs.length; i++) { for (let n = 0; n < 8 && !txs[i].done && !txs[i].failed; n++) { txs[i].go(); await room.flush(); } }
    deliver(now());
  }
  assert.deepEqual(ids(server().players), []);
  assert.deepEqual(ids(app.S.players), [], 'this screen shows the room');
}));

/* A player this phone adds is still waited for: an older update without them does not take them off the screen. */
test('a player added here is still kept through an older update while their save is on its way', withTimers(async () => {
  const room = stampedRoom();
  const { app, finish, fire, deliver, elsewhere, now, set, server } = room;
  set('players', app.S.players.concat([N('n7')]));
  await fire();                                     // save 1 adds n7
  deliver(elsewhere(r => { r.year = 2030; }));      // another phone's update, without n7
  assert.deepEqual(ids(app.S.players), ['n7', 'p1', 'p2'], 'n7 stays on the screen');
  await finish(0);
  deliver(now());
  await settle(room, 1);
  assert.deepEqual(ids(server().players), ['n7', 'p1', 'p2']);
  assert.deepEqual(ids(app.S.players), ['n7', 'p1', 'p2']);
  assert.equal(server().year, 2030);
}));
