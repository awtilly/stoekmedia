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

/* Two bracket saves are on their way when the phone goes Home and comes straight back. The second is refused and
 * given up; the first is still running, so the room cannot be shown again at that moment (its update is still to
 * come). Another phone's update arrives meanwhile, then the first save's own update, then its confirmation. From
 * there the winner only the given-up save carried was on this screen with no save on its way and no save waiting,
 * which is also what a score check filling slots looks like: it was kept as a "fill" at every later update, on
 * this one screen, and nothing ever sent it. The room never had it. */
const givenUpWhileEarlierSaveRuns = async carry => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();                                   // save 1
  r.txs[0].go(); await r.flush();                   // it has read the room
  carry(r, 1, 'S8');
  await r.fire();                                   // save 2 carries the next winner
  comeBack(r.app);
  r.deliver(r.now());                               // the new visit is shown the room
  await r.refuse(1, 'internal');                    // save 2 is given up; save 1 is still running
  r.deliver(r.elsewhere(room => { room.ub = false; })); // another phone's update meanwhile
  r.txs[0].hold = true;
  await r.finish(0);                                // save 1 is in the room, its confirmation still on its way
  r.deliver(r.now());                               // its own update arrives first
  r.txs[0].release(); await r.flush(); await r.flush();
  return r;
};

test('a hand-tapped winner whose save was given up after Home and back does not stay on this screen', withTimers(async () => {
  const r = await givenUpWhileEarlierSaveRuns(tap);
  r.deliver(r.elsewhere(room => { room.ub = true; }));  // the next update from anybody
  assert.equal(r.server().bracket.South[1], null, 'the room never got the winner');
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South, 'the screen shows the room\'s bracket');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
  await settle(r, [1]);
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South, 'and goes on showing it');
}));

test('the same for a scored final that save carried', withTimers(async () => {
  const r = await givenUpWhileEarlierSaveRuns(fill);
  r.deliver(r.elsewhere(room => { room.ub = true; }));
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South, 'the screen shows the room\'s bracket');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
}));

/* One update only: after it the usual rule is back. A final a score check fills afterwards, before its save is
 * started, is still kept when an update without it arrives. */
test('after that update a score check\'s fills are kept as before', withTimers(async () => {
  const r = await givenUpWhileEarlierSaveRuns(tap);
  r.deliver(r.elsewhere(room => { room.ub = true; }));
  assert.equal(r.app.S.bracket.South[1], null);
  r.app.S.bracket.South[2] = 'S5'; r.app.eval('syncGames()');   // a final filled by a score check, no save started yet
  r.deliver(r.elsewhere(room => { room.ub = false; }));
  assert.equal(r.app.S.bracket.South[2], 'S5', 'the fill stays on the screen');
}));

/* A phone that has not given up any save: a fill on the screen with no save on its way is kept, as before. */
test('without a given-up save a fill on the screen is kept when an update arrives', withTimers(async () => {
  const r = bracketRoom();
  r.app.S.bracket.South[2] = 'S5'; r.app.eval('syncGames()');
  r.deliver(r.elsewhere(room => { room.ub = false; }));
  assert.equal(r.app.S.bracket.South[2], 'S5');
}));
