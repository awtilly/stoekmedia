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

/* With no connection a save goes out as a plain write of the screen's whole copy. The copy the pending-edit check
 * compares the screen with stayed where the failed save had put it, so a winner tapped while that save was on its way
 * (and carried by the plain write) looked like a final "filled since the last save" for good: every later update kept
 * it on this screen and no save sent it again. When another phone's write replaced the room, this phone went on
 * showing a bracket and a games list the room did not have. */
/** A setting's save is on its way, a winner is tapped meanwhile, and the save finds no connection: one plain write. */
const offlineSaveWithLaterFill = async r => {
  r.set('ub', false);
  await r.fire();                       // the setting's save starts
  fill(r, 0, 'S1');                     // a winner tapped while it is on its way
  await r.refuse(0, 'unavailable');     // no connection: the plain write sends the screen as it is now
  assert.equal(r.server().bracket.South[0], 'S1', 'the plain write carried the winner');
  await r.fire();                       // the waiting save finds nothing left to send
  assert.equal(r.txs.length, 1, 'no second save');
};

test('after an offline save, another phone\'s whole-room write is shown as it is', withTimers(async () => {
  const r = bracketRoom();
  await offlineSaveWithLaterFill(r);
  // another phone, offline since before that, delivers its own whole copy: no winner, its own setting
  r.deliver(r.elsewhere(room => { room.bracket.South[0] = null; room.games = []; room.rp = [2, 3, 5, 8, 13, 21]; }));
  assert.equal(r.app.S.bracket.South[0], null, 'the screen shows the room\'s bracket');
  assert.equal(gameIds(r.app.S), gameIds(r.server()), 'and the room\'s games list');
  await r.fire();
  assert.equal(r.txs.length, 1, 'nothing is sent for it');
  assert.equal(r.server().bracket.South[0], null);
}));

test('after an offline save, a later update that only adds a winner leaves this phone equal to the room', withTimers(async () => {
  const r = bracketRoom();
  await offlineSaveWithLaterFill(r);
  r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));
  assert.deepEqual(r.app.S.bracket.South.slice(0, 2), ['S1', 'S8']);
  assert.equal(JSON.stringify(r.app.S.bracket), JSON.stringify(r.server().bracket));
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
}));

test('the offline save itself still sends what the screen shows (pin)', withTimers(async () => {
  const r = bracketRoom();
  await offlineSaveWithLaterFill(r);
  assert.equal(r.server().ub, false, 'the setting');
  assert.equal(gameIds(r.server()), 'South_0:S1', 'and the games list of the winner');
  // a tap after it is saved like any other
  fill(r, 1, 'S8');
  await r.fire();
  await r.finish(1);
  assert.deepEqual(r.server().bracket.South.slice(0, 2), ['S1', 'S8']);
}));

/* Second cause: a bracket save of an EARLIER visit (Home and straight back) is still on its way when the offline save
 * sends the whole screen. That older save kept every winner on this screen "until it lands", the ones the offline
 * save had already sent included; replaced in the room by another phone's write, they stayed on this screen only. */
const comeBack = r => {
  r.app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {}, set: async data => { r.srv.state = data.state; r.srv.v++; } }) });
  r.app.connectToRoom('AAAA');
  r.deliver(r.now());
};

test('an earlier visit\'s bracket save on its way does not keep winners an offline save has already sent', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();                       // save 0 (the bracket) is on its way
  comeBack(r);                          // Home and straight back: save 0 belongs to the earlier visit
  r.set('ub', false);
  await r.fire();                       // save 1
  fill(r, 1, 'S8');
  await r.refuse(1, 'unavailable');     // no connection: the plain write sends the whole screen, S1 and S8
  assert.deepEqual(r.server().bracket.South.slice(0, 2), ['S1', 'S8']);
  // another phone's whole copy replaces the room
  r.deliver(r.elsewhere(room => { room.bracket.South[0] = null; room.bracket.South[1] = null; room.games = []; room.rp = [2, 3, 5, 8, 13, 21]; }));
  assert.equal(r.app.S.bracket.South[1], null, 'the winner the room no longer has is not shown');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
  await r.finish(0);                    // the earlier visit's save lands: its own final fills the open slot
  r.deliver(r.now());
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(JSON.stringify(r.app.S.bracket), JSON.stringify(r.server().bracket), 'screen and room agree');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
}));

/* Third cause: a transaction that carries the bracket writes the games list that bracket makes, and after an update
 * the screen's list is made from the screen's bracket. The offline save sent the list as it stood on the screen. */
test('an offline save sends the games list its bracket makes', withTimers(async () => {
  const r = bracketRoom();
  r.set('ub', false);
  await r.fire();
  r.app.S.bracket.South[0] = 'S1';      // a winner on the screen whose games list has not been rebuilt yet
  r.app._debouncedFirestoreWrite();
  await r.refuse(0, 'unavailable');
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(gameIds(r.server()), 'South_0:S1', 'the room\'s games list matches its bracket');
  assert.equal(gameIds(r.app.S), 'South_0:S1', 'and so does the screen\'s');
  await r.fire();
  assert.equal(r.txs.length, 1, 'nothing left to send');
}));
