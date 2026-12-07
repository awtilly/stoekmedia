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

/* A bracket save is confirmed; its own update has not reached this phone yet, so its finals are still held on the
 * screen against older updates. The next final starts a newer save, which takes over that hold. When the newer
 * save then failed (no connection: it is tried again later), the hold was simply dropped, because the earlier save
 * was "confirmed and over". An older update that arrived next (another phone's commit from before the first save)
 * emptied the first save's winner on this screen, and the retry wrote the slot empty for everybody. The earlier
 * save is now kept under the newer one until its own update has been seen, confirmed or not. */
test('a newer save that finds no connection gives the hold back to a confirmed save whose update is still to come', withTimers(async () => {
  const r = bracketRoom();
  const older = fillElsewhere(r, 3, 'S4', 'S4', 'S13'); // another phone's commit; its update reaches this phone late
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);                                   // save 1 is in the room and confirmed; its own update not seen yet
  assert.equal(r.server().bracket.South[0], 'S1');
  fill(r, 1, 'S8');
  await r.fire();                                      // save 2 starts
  assert.equal(r.txs.length, 2);
  await r.refuse(1, 'unavailable');                    // no connection: tried again later
  r.deliver(older);                                    // the late older update: no S1 in it
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the confirmed winner stays on this screen');
  mock.timers.tick(130000); await r.flush();           // the retry
  for (let i = 2; i < r.txs.length; i++) await r.finish(i);
  assert.equal(r.server().bracket.South[0], 'S1', 'and is not written empty by the retry');
  assert.equal(r.server().bracket.South[1], 'S8');
  assert.equal(r.server().bracket.South[3], 'S4');
  r.deliver(r.now());                                  // the room as it is now
  assert.deepEqual([0, 1, 3].map(i => r.app.S.bracket.South[i]), ['S1', 'S8', 'S4'], 'this screen ends on the room');
}));

test('the same with the newer save refused outright', withTimers(async () => {
  const r = bracketRoom();
  const older = fillElsewhere(r, 3, 'S4', 'S4', 'S13');
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);
  fill(r, 1, 'S8');
  await r.fire();
  await r.refuse(1);
  r.deliver(older);
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the confirmed winner stays on this screen');
}));

test('once the confirmed save\'s own update has been seen nothing is held any more', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);
  r.deliver(r.now());                                  // its own update
  fill(r, 1, 'S8');
  await r.fire();
  await r.refuse(1, 'unavailable');
  r.deliver(r.elsewhere(room => {                      // a NEWER update: the commissioner corrected the winner
    room.bracket.South[0] = 'S16';
    room.games = [{ id: 'South_0', round: 1, t1: 'S1', t2: 'S16', wid: 'S16' }];
  }));
  assert.equal(r.app.S.bracket.South[0], 'S16', 'a newer correction from another phone is shown');
}));
