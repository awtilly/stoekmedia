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

/* A bracket save is on its way, a newer final is already waiting for its own save, and another phone's update that
 * only adds winners arrives. The update used to replace the bracket on the screen. The save on its way landed all
 * the same; the screen then lacked its winners, and the next save emptied them in the room for everybody. */
test('a save on its way and a newer final waiting: another phone\'s update leaves both on the screen and nothing is emptied in the room', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();                                   // save 1 is on its way
  fill(r, 1, 'S8');                                 // the next final, waiting for its own save
  r.deliver(fillElsewhere(r, 2, 'S5', 'S5', 'S12')); // another phone's winner arrives
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the final on its way is still shown');
  assert.equal(r.app.S.bracket.South[1], 'S8', 'and the one waiting');
  assert.equal(r.app.S.bracket.South[2], 'S5', 'next to the one the update brought');
  await r.finish(0);
  r.deliver(r.now());
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5');
  r.deliver(r.now());
  assert.deepEqual(r.app.S.bracket.South.slice(0, 3), ['S1', 'S8', 'S5']);
}));

test('the same when the update arrives after the save on its way has landed, before its confirmation', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  r.txs[0].go(); await r.flush();                   // save 1 has read the room
  fill(r, 1, 'S8');
  const other = fillElsewhere(r, 2, 'S5', 'S5', 'S12');
  r.deliver(other);
  assert.deepEqual(r.app.S.bracket.South.slice(0, 3), ['S1', 'S8', 'S5']);
  await r.finish(0);                                // lost the race once, runs again, lands
  r.deliver(r.now());
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5');
}));

test('a correction from the commissioner in that moment still wins on the screen', withTimers(async () => {
  const r = bracketRoom();
  r.deliver(fillElsewhere(r, 3, 'S4', 'S4', 'S13')); // a winner everybody has seen
  fill(r, 0, 'S1');
  await r.fire();
  fill(r, 1, 'S8');
  r.deliver(r.elsewhere(room => { room.bracket.South[3] = 'S13'; room.games = room.games.map(g => g.id === 'South_3' ? Object.assign({}, g, { wid: 'S13' }) : g); }));
  assert.equal(r.app.S.bracket.South[3], 'S13', 'the corrected winner is shown');
}));

/* During a score check, with this phone's previous bracket save confirmed: an update from before that save, delivered
 * late, took the save's winners off the screen, and the check's own save then emptied them in the room. */
test('an update from before this phone\'s confirmed save, arriving during the next score check, takes nothing off the screen', withTimers(async () => {
  const r = bracketRoom();
  const old = r.now();                              // the room before this phone's first final, still on its way
  fill(r, 0, 'S1');
  await r.fire();
  await r.finish(0);                                // saved and confirmed
  vm.runInThisContext('_scoreChecks = 1;');
  try {
    r.app.S.bracket.South[1] = 'S8';                // the next check fills a final
    r.deliver(old);                                 // the late, older update
    assert.equal(r.app.S.bracket.South[0], 'S1', 'the confirmed final stays');
    assert.equal(r.app.S.bracket.South[1], 'S8', 'next to the one being scored');
    r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite();
  } finally { vm.runInThisContext('_scoreChecks = 0;'); }
  await r.fire();
  await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8');
}));
