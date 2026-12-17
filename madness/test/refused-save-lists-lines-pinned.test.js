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

/* A save that is refused clears what it had on its way: the players it was adding, the players it was removing,
 * and its place among the bracket saves. A line-by-line check found changes to those lines unnoticed: no test
 * looked at the lists themselves after a refusal (a player taken off the screen while their add was refused is
 * remembered as gone; one still on the screen is not; a removal of another running save stays listed; an earlier
 * bracket save keeps its place when the one after it is refused). */
const run = code => vm.runInThisContext(code);
const lists = () => JSON.parse(JSON.stringify(run('({ adding: _rosterInFlight, gone: _rosterGone, removing: _rosterRemoving, handed: _handedOver })')));
const add = (r, id) => { r.app.S.players = r.app.S.players.concat([N(id)]); r.app._debouncedFirestoreWrite(); };
const takeOff = (r, id) => { r.app.S.players = r.app.S.players.filter(p => p.id !== id); };

test('a refused add, the player still on the screen: nothing stays listed, and the player is not remembered as gone', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();
  assert.deepEqual(lists().adding, { p2: 1 });
  await r.refuse(0);
  const l = lists();
  assert.deepEqual([l.adding, l.gone, l.handed], [{}, {}, {}]);
  assert.deepEqual(r.app.S.players.map(p => p.id), ['p1', 'p2'], 'still on the screen, to be sent again');
}));

test('a refused add, the player taken off the screen meanwhile: remembered as gone for three updates', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();
  takeOff(r, 'p2');                                    // tapped off again while the save is on its way
  await r.refuse(0);
  const l = lists();
  assert.deepEqual([l.adding, l.gone, l.handed], [{}, { p2: 3 }, {}]);
}));

test('a refused removal is no longer listed; the removal of another running save stays', withTimers(async () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => { room.players.push(N('p2'), N('p3')); }));
  takeOff(r, 'p2'); r.app._debouncedFirestoreWrite();
  await r.fire();                                      // save 0 removes p2
  takeOff(r, 'p3'); r.app._debouncedFirestoreWrite();
  await r.fire();                                      // save 1 removes p3
  assert.equal(r.txs.length, 2);
  assert.deepEqual(lists().removing, { p2: 1, p3: 2 });
  await r.refuse(0);
  assert.equal(lists().removing.p3, 2, 'save 1 is still removing p3');
  assert.equal('p2' in lists().removing && lists().removing.p2 === 1, false, 'save 0 no longer is');
}));

/** A room with the sixteen South teams (S1 ... S16) and an empty bracket, shown to this phone. */
const bracketRoom = () => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => {
    room.teams = Array.from({ length: 16 }, (_, i) => ({ id: 'S' + (i + 1), name: 'S' + (i + 1), seed: i + 1, region: 'South', ncaaId: 'n' + (i + 1) }));
    room.bracket = { South: Array(15).fill(null), East: Array(15).fill(null), Midwest: Array(15).fill(null), West: Array(15).fill(null), ff: Array(3).fill(null) };
    room.games = [];
  }));
  return r;
};
const fill = (r, gi, id) => { r.app.S.bracket.South[gi] = id; r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); };
/** The numbers of the bracket saves on their way, newest first. */
const bracketSaves = () => run('(() => { const out = []; for(let g = _inFlight.bracket; g; g = g.prev) out.push(g.no); return out; })()');

test('three bracket saves on their way, the middle one refused: the first keeps its place behind the third', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1'); await r.fire();
  fill(r, 1, 'S8'); await r.fire();
  fill(r, 2, 'S5'); await r.fire();
  assert.equal(r.txs.length, 3);
  assert.deepEqual(bracketSaves(), [3, 2, 1]);
  await r.refuse(1);
  assert.deepEqual(bracketSaves().filter(no => no <= 3), [3, 1]);
}));

test('an add given to the queued write for want of a connection, the player taken off the screen meanwhile: remembered as gone', withTimers(async () => {
  const r = stampedRoom();
  add(r, 'p2');
  await r.fire();
  takeOff(r, 'p2');
  await r.refuse(0, 'unavailable');                    // no connection: a queued write takes the save's place
  assert.deepEqual(r.server().players.map(p => p.id), ['p1'], 'the queued write is the screen as it is now');
  const l = lists();
  assert.deepEqual([l.adding, l.gone], [{}, { p2: 3 }]);
  assert.deepEqual(r.app.S.players.map(p => p.id), ['p1']);
}));
