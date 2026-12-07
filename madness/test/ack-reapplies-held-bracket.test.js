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

/* A bracket save lands; before its confirmation reaches this phone, an update from another phone arrives. The finals
 * of the save stay on the screen over that update (the hold: "my save is still to land"). At the confirmation the
 * room as last seen is shown after all, in case that update was already newer than the save. That second look was
 * only taken when the screen still showed exactly the save's bracket; with the other phone's winner laid on top it
 * never did, and a winner the room had lost (the update was another phone's whole copy, written after this save)
 * stayed on this one screen for good, with nothing left to send it. */
/** The save's transaction writes to the room; its confirmation is held back until release(). */
const commitHeld = async (r, i) => {
  r.txs[i].hold = true;
  for (let n = 0; n < 8 && !r.txs[i].done; n++) { r.txs[i].go(); await r.flush(); }
  assert.equal(r.txs[i].done, true);
  return async () => { r.txs[i].release(); await r.flush(); await r.flush(); };
};

test('a held bracket with another phone\'s winner on top is looked at again when the save is confirmed', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  const confirm = await commitHeld(r, 0);
  assert.equal(r.server().bracket.South[0], 'S1', 'the save is in the room');
  // another phone's whole copy, from before this save, lands after it: its own winner, without this phone's
  const copy = r.elsewhere(room => { room.bracket.South[0] = null; room.bracket.South[1] = 'S8'; room.games = [{ id: 'South_1', round: 1, t1: 'S8', t2: 'S9', wid: 'S8' }]; });
  r.deliver(copy);
  assert.equal(r.app.S.bracket.South[0], 'S1', 'held while the save is not confirmed');
  assert.equal(r.app.S.bracket.South[1], 'S8');
  await confirm();
  assert.deepEqual(JSON.parse(JSON.stringify(r.app.S.bracket)), r.server().bracket, 'the screen shows the room');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
}));

test('where the room has both winners, the confirmation changes nothing and sends nothing', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  const confirm = await commitHeld(r, 0);
  r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));   // a fill laid over the room, this phone's winner included
  await confirm();
  assert.equal(r.app.S.bracket.South[0], 'S1');
  assert.equal(r.app.S.bracket.South[1], 'S8');
  assert.deepEqual(JSON.parse(JSON.stringify(r.app.S.bracket)), r.server().bracket);
  mock.timers.tick(5000); await r.flush();
  assert.equal(r.txs.length, 1, 'no further save');
}));

test('a held bracket the phone has since CHANGED is not replaced at the confirmation', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  const confirm = await commitHeld(r, 0);
  r.deliver(r.elsewhere(room => { room.bracket.South[0] = null; room.bracket.South[1] = 'S8'; room.games = [{ id: 'South_1', round: 1, t1: 'S8', t2: 'S9', wid: 'S8' }]; }));
  fill(r, 0, 'S16');                                   // a correction tapped here before the confirmation
  await confirm();
  assert.equal(r.app.S.bracket.South[0], 'S16', 'the newer tap stays and waits for its own save');
}));
