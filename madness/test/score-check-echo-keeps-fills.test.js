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

/* A score check fills its finals one by one and starts the save at its end. While it runs, this phone's PREVIOUS
 * bracket save can be confirmed with its echo still on the way: the echo (or any update in that moment) used to
 * replace the bracket on the screen, and the finals the check had filled since, already reported, were never
 * filled again. During a score check they now stay, laid over the bracket the update brings. */
/** A final filled by a running score check: the slot only, no save yet. */
const fillInCheck = (r, gi, id) => { r.app.S.bracket.South[gi] = id; };
const checkRunning = (r, on) => vm.runInThisContext('_scoreChecks = ' + (on ? 1 : 0) + ';');

test('the echo of this phone\'s own confirmed save, arriving during the next score check, keeps that check\'s final', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);                                // saved and confirmed; its echo has not arrived
  checkRunning(r, true);
  fillInCheck(r, 1, 'S8');                          // the next check fills a final
  r.deliver(r.now());                               // the echo of the first save
  assert.equal(r.app.S.bracket.South[0], 'S1');
  assert.equal(r.app.S.bracket.South[1], 'S8', 'the final being scored is still on the screen');
  r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); // the check ends: its save
  checkRunning(r, false);
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8');
}));

test('a score check on a screen that an older update has put behind the room keeps its final and takes the room\'s winners', withTimers(async () => {
  const r = bracketRoom();
  const old = r.now();                              // an update from before this phone's first final, still on its way
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);                                // saved and confirmed
  r.deliver(old);                                   // the older update arrives late: the screen is behind the room for a moment
  checkRunning(r, true);
  fillInCheck(r, 1, 'S8');
  r.deliver(r.now());                               // the room as it is (with S1)
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the room\'s winner is shown again');
  assert.equal(r.app.S.bracket.South[1], 'S8', 'next to the final being scored');
  r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite();
  checkRunning(r, false);
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8', 'and the save does not empty it in the room');
}));

test('another phone\'s final arriving during the check, before the echo: both finals end up on the screen and in the room', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);
  checkRunning(r, true);
  fillInCheck(r, 1, 'S8');
  r.deliver(fillElsewhere(r, 2, 'S5', 'S5', 'S12')); // carries S1 (the save has landed) and the other phone's S5
  assert.equal(r.app.S.bracket.South[0], 'S1');
  assert.equal(r.app.S.bracket.South[1], 'S8', 'the final being scored stays');
  assert.equal(r.app.S.bracket.South[2], 'S5', 'next to the one the update brought');
  r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite();
  checkRunning(r, false);
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5');
}));

test('checkGameFinals counts itself in and out, also when it returns early or fails', async () => {
  const r = bracketRoom();
  const count = () => vm.runInThisContext('_scoreChecks');
  const teams = r.app.S.teams;
  r.app.S.teams = [];
  await r.app.checkGameFinals();                    // nothing to check: returns before counting
  assert.equal(count(), 0);
  r.app.S.teams = teams;
  let during = -1;
  const g = { id: 'f220-a', state: 'post', completed: true, tournament: true, away: { get ncaaId() { during = count(); throw new Error('boom'); } }, home: { ncaaId: 'n2' } };
  vm.runInThisContext('liveScores').length = 0;
  vm.runInThisContext('liveScores').push(g);
  await assert.rejects(Promise.resolve().then(() => r.app.checkGameFinals([g])));
  vm.runInThisContext('liveScores').length = 0;
  assert.equal(during, 1, 'counted while the check runs');
  assert.equal(count(), 0, 'and counted out again after a failure');
});
