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

/* The bracket is saved as one key, but it is filled one game at a time, by whichever phone sees a final first. A
 * save that was slow to land used to write its whole, older bracket: the winners other phones had saved meanwhile

/* While a save runs, each read of the room marks the players this phone is still adding whom the room already
 * holds (_addLanded): a later run that no longer finds them knows they were removed on another phone, not that
 * they are still to be added. Three things can say "this phone is adding them": the list of adds on their way,
 * this save's own adds, and the adds of an earlier save this one lists. A line-by-line check found that no test
 * told the three apart, nor noticed every room player being marked. */
const run = code => vm.runInThisContext(code);
const marked = () => Object.keys(run('_addLanded')).sort();
const add = (r, id) => { r.app.S.players = r.app.S.players.concat([N(id)]); r.app._debouncedFirestoreWrite(); };
/** What entering the same room again does to the list of adds on their way (connectToRoom empties it). */
const backIntoRoom = () => run('_rosterInFlight = {};');
/** The save's transaction writes to the room; its confirmation does not reach the phone. */
const landUnconfirmed = async (r, i) => {
  r.txs[i].hold = true;
  for (let n = 0; n < 8 && !r.txs[i].done; n++) { r.txs[i].go(); await r.flush(); }
  assert.equal(r.txs[i].done, true);
};

test('a room player this phone is not adding is never marked as a landed add', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();
  r.txs[0].go(); await r.flush();                      // the save reads the room: Ann only
  assert.deepEqual(marked(), []);
  r.elsewhere(room => { room.players.push(N('p3')); }); // another phone adds p3 before the save is written
  r.txs[0].go(); await r.flush();                      // lost the race
  r.txs[0].go(); await r.flush();                      // reads again: Ann and p3
  assert.deepEqual(marked(), [], 'neither is an add of this phone');
  await r.finish(0);
  assert.deepEqual(r.server().players.map(p => p.id).sort(), ['p1', 'p2', 'p3']);
}));

test('an add that landed unconfirmed is marked by a later save of this phone that no longer lists the player', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();                                      // save 0 is adding p2
  await landUnconfirmed(r, 0);                         // p2 is in the room, this phone has not heard so
  assert.deepEqual(marked(), [], 'save 0 itself never read a room with p2');
  r.app.S.players = r.app.S.players.filter(p => p.id !== 'p2'); r.app._debouncedFirestoreWrite(); // taken off again here
  await r.fire();                                      // save 1: the roster without p2
  assert.equal(r.txs.length, 2);
  r.txs[1].go(); await r.flush();                      // save 1 reads the room
  assert.deepEqual(marked(), ['p2']);
}));

test('a save marks its own add when it reads the room again, also after Home and back', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();
  r.txs[0].rerun = true;                               // lands, the confirmation is lost, Firestore runs it again
  for (let n = 0; n < 8 && !r.txs[0].done; n++) { r.txs[0].go(); await r.flush(); }
  assert.deepEqual(r.server().players.map(p => p.id), ['p1', 'p2']);
  assert.deepEqual(marked(), []);
  backIntoRoom();
  r.txs[0].ack(); await r.flush();
  r.txs[0].go(); await r.flush();                      // the second run reads the room: p2 is there
  assert.deepEqual(marked(), ['p2']);
}));

test('a save that lists a player an earlier save was adding marks them, also after Home and back', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();                                      // save 0 is adding p2
  r.set('ub', false);
  await r.fire();                                      // save 1: a setting; its copy of the roster lists p2
  assert.equal(r.txs.length, 2);
  await landUnconfirmed(r, 0);
  backIntoRoom();
  r.txs[1].go(); await r.flush();                      // save 1 reads the room: p2 is there
  assert.deepEqual(marked(), ['p2']);
}));
