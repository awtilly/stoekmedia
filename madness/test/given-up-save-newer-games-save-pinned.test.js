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
 * were emptied again, and a phone that had already reported those finals did not fill them a second time. A save
 * that only fills open slots is now laid over the room's bracket. */
/** A room with the sixteen South teams (S1 … S16) and an empty bracket, shown to this phone. */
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
/** The same on another phone, already in the room. */
const fillElsewhere = (r, gi, id, t1, t2) => r.elsewhere(room => { room.bracket.South[gi] = id; room.games.push({ id: 'South_' + gi, round: 1, t1, t2, wid: id }); });
const gameIds = room => room.games.map(g => g.id + ':' + g.wid).sort().join(' ');

/** The phone goes Home and comes straight back into the same room: a new visit, same screen copy. */
const comeBack = app => {
  app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  app.connectToRoom('AAAA');
};
const settle = async (r, skip) => {
  for (let round = 0; round < 4; round++) {
    await r.fire();
    for (let i = 0; i < r.txs.length; i++) if (!skip.includes(i) && !r.txs[i].failed) await r.finish(i);
    r.deliver(r.now());
  }
};

/** A winner tapped by hand on the Bracket tab. */
const tap = (r, gi, id) => { vm.runInThisContext('_bracketTappedByHand()'); r.app.S.bracket.South[gi] = id; r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); };

/* Line 864 of js/60-rooms.js (the given-up bracket save hands the bracket back to the earlier bracket save that is
 * still running). The games list goes with it ONLY when the given-up save was also the newest one to send the games
 * list. Here a third, newer save carries the games list: it stays that save's to send, the earlier save's second
 * run sends its own winner and leaves the games list as the room has it, and the newest save then writes the list
 * that the room's bracket makes. */
const threeSaves = async () => {
  const r = bracketRoom();
  r.deliver(fillElsewhere(r, 0, 'S1', 'S1', 'S16'));  // the room has S1 as that game's winner
  tap(r, 0, 'S16');                                 // corrected by hand on this phone
  await r.fire();                                   // save 1: bracket + games
  r.txs[0].go(); await r.flush();                   // it has read the room
  tap(r, 1, 'S8');
  await r.fire();                                   // save 2: bracket + games
  r.app.S.games = r.app.S.games.map(g => Object.assign({}, g, { note: 'x' }));
  r.app._debouncedFirestoreWrite();
  await r.fire();                                   // save 3: the games list alone
  assert.equal(r.txs.length, 3, 'three saves are on their way');
  assert.deepEqual(vm.runInThisContext('[_keyWriteNo.bracket, _keyWriteNo.games]'), [2, 3], 'the bracket is save 2\'s, the games list save 3\'s');
  comeBack(r.app);
  r.deliver(r.now());                               // the new visit is shown the room
  await r.refuse(1, 'internal');                    // save 2 is given up; saves 1 and 3 are still running
  return r;
};

test('a given-up bracket save leaves the games list with a newer save that carries it', withTimers(async () => {
  const r = await threeSaves();
  assert.deepEqual(vm.runInThisContext('[_keyWriteNo.bracket, _keyWriteNo.games]'), [1, 3], 'the bracket goes back to save 1, the games list stays save 3\'s');
  r.deliver(r.elsewhere(room => { room.ub = false; })); // another phone's update: save 1 has to run again
  await r.finish(0);
  assert.equal(r.server().bracket.South[0], 'S16', 'the earlier save\'s correction is in the room');
  assert.equal(r.server().bracket.South[1], null, 'the given-up save\'s winner is not');
  assert.equal(gameIds(r.server()), 'South_0:S1', 'the games list is not the earlier save\'s to send: it is left as the room has it');
  await r.finish(2);
  assert.equal(gameIds(r.server()), 'South_0:S16', 'the newest save writes the list the room\'s bracket makes');
  assert.equal(r.server().ub, false, 'the other phone\'s change is kept');
}));

/* The other side of the same line: with no newer games save, the games list goes back to the earlier save together
 * with the bracket. */
test('with no newer games save the games list goes back to the earlier save with the bracket', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  r.txs[0].go(); await r.flush();
  fill(r, 1, 'S8');
  await r.fire();
  comeBack(r.app);
  r.deliver(r.now());
  await r.refuse(1, 'internal');
  assert.deepEqual(vm.runInThisContext('[_keyWriteNo.bracket, _keyWriteNo.games]'), [1, 1]);
  r.deliver(r.elsewhere(room => { room.ub = false; }));
  await r.finish(0);
  assert.equal(gameIds(r.server()), 'South_0:S1', 'the earlier save sends the games list of its own bracket');
}));
