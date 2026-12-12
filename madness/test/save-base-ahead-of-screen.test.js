const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Same hand-stepped fake server as given-up-save-room-shown-later.test.js (one transaction can be refused). */
function stampedRoom() {
  const app = createApp();
  const srv = { state: null, v: 0 };
  const txs = [];
  const flush = () => new Promise(r => setImmediate(r));
  const stamp = v => ({ seconds: 1000 + v, nanoseconds: 0 });
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' }, Timestamp: function () {} } };
  app.db = {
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
  vm.runInThisContext('_scoreChecks = 0; _bracketGivenUp = false;');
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
    fire: async () => { mock.timers.tick(800); await flush(); },
    elsewhere: fn => { const r = JSON.parse(srv.state); fn(r); srv.state = JSON.stringify(r); srv.v++; return now(); }
  };
}
const withTimers = fn => async () => { mock.timers.enable({ apis: ['setTimeout'] }); try { await fn(); } finally { mock.timers.reset(); } };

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
const gameIds = room => room.games.map(g => g.id + ':' + g.wid).sort().join(' ');

/** The same final on another phone, already in the room. */
const fillElsewhere = (r, gi, id, t1, t2) => r.elsewhere(room => { room.bracket.South[gi] = id; room.games.push({ id: 'South_' + gi, round: 1, t1, t2, wid: id }); });
const reset = () => vm.runInThisContext('if(typeof _roomShowOwed !== "undefined") _roomShowOwed = false;');
const without = (r, base, mine, theirs) => r.app.eval('_bracketWithoutUnshown(' + JSON.stringify(base) + ',' + JSON.stringify(mine) + ',' + JSON.stringify(theirs) + ')');

/* The copy a save is compared with (its baseline) is the last room update this phone applied. That update can hold a
 * winner another phone saved which this screen never showed, because the screen was keeping its own bracket for a
 * newer final at that moment. The next save then read "the baseline has it, this copy does not" as a winner cleared
 * here and sent the whole bracket: the other phone's winner was emptied for the whole pool until the next score
 * check. The order of updates that leads there was only reached in the tournament-night simulator, so the first test
 * puts the phone into that state directly: the baseline is set to the room's copy by hand. */
test('a baseline ahead of the screen: the save keeps the winner this screen never showed', withTimers(async () => {
  reset();
  const r = bracketRoom();
  const other = fillElsewhere(r, 1, 'S8', 'S8', 'S9');   // another phone's final is in the room
  fill(r, 2, 'S5');                                      // a final scored here, waiting for its save
  vm.runInThisContext('_syncBase = ' + JSON.stringify(other.state) + ';'); // the update was applied, the screen kept
  assert.equal(r.app.S.bracket.South[1], null, 'this screen never showed the other winner');
  await r.fire();
  await r.finish(0);
  assert.equal(r.server().bracket.South[2], 'S5', 'the final scored here is in the room');
  assert.equal(r.server().bracket.South[1], 'S8', 'and the other phone\'s winner is still there');
  assert.equal(gameIds(r.server()), 'South_1:S8 South_2:S5');
}));

test('a winner un-tapped by hand is still cleared in the room', withTimers(async () => {
  reset();
  const r = bracketRoom();
  r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));
  assert.equal(r.app.S.bracket.South[1], 'S8');
  r.app.S.bracket.South[1] = null;                       // the commissioner takes the winner back
  r.app.eval('_bracketTappedByHand()');
  r.app.eval('syncGames()');
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.finish(0);
  assert.equal(r.server().bracket.South[1], null, 'the correction reaches the room');
  assert.equal(gameIds(r.server()), '');
}));

test('a second final saved after a slow first save keeps the winner another phone saved in between', withTimers(async () => {
  reset();
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();                                        // save 1 is on its way
  fillElsewhere(r, 1, 'S8', 'S8', 'S9');                 // another phone's final lands first; this phone is not shown it
  fill(r, 2, 'S5');                                      // a second final here while save 1 is still out
  await r.finish(0);                                     // save 1 lands: the room has S1 and S8
  r.deliver(r.now());
  assert.equal(r.app.S.bracket.South[2], 'S5', 'the fill not sent yet stays on this screen');
  await r.fire();
  if (r.txs[1]) await r.finish(1);
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5');
}));

test('the helper takes out only winners the room holds and this copy lacks', () => {
  const r = bracketRoom();
  const B = (a, b, c) => ({ South: [a, b, c], ff: [null] });
  assert.deepEqual(without(r, B('S1', 'S8', null), B('S1', null, 'S5'), B('S1', 'S8', null)), B('S1', null, null), 'not shown here: not a clear');
  assert.deepEqual(without(r, B('S1', 'S8', null), B('S1', null, null), B('S1', null, null)), B('S1', 'S8', null), 'the room lacks it too: kept');
  assert.deepEqual(without(r, B('S1', 'S8', null), B('S1', null, null), B('S1', 'S9', null)), B('S1', 'S8', null), 'the room holds another team: kept');
  assert.deepEqual(without(r, B('S1', 'S8', null), B('S1', 'S9', null), B('S1', 'S8', null)), B('S1', 'S8', null), 'changed here, not emptied: kept');
});

test('the helper leaves the baseline alone when the brackets do not have the same shape', () => {
  const r = bracketRoom();
  const base = { South: ['S1', 'S8'], ff: [null] };
  assert.deepEqual(without(r, base, { South: ['S1'], ff: [null] }, { South: ['S1', 'S8'], ff: [null] }), base);
  assert.deepEqual(without(r, base, { South: ['S1', null] }, { South: ['S1', 'S8'], ff: [null] }), base);
  assert.equal(without(r, null, { South: [] }, { South: [] }), null);
  assert.deepEqual(without(r, base, null, base), base);
});

/* Not every clear is a tap on a game: changing the Final Four pairing takes back a semifinal winner that no longer
 * belongs to its pair. That clear travels with the pairing and must reach the room. */
test('a semifinal winner cleared by a Final Four pairing change is cleared in the room', withTimers(async () => {
  reset();
  const r = bracketRoom();
  r.deliver(r.elsewhere(room => { room.bracket.South[14] = 'S1'; room.bracket.ff[0] = 'S1'; }));
  assert.equal(r.app.S.bracket.ff[0], 'S1');
  r.app.S.ffPairs = [['East', 'Midwest'], ['South', 'West']];
  r.app.S.bracket.ff[0] = null;                          // what cascadeFF does: S1 (South) is no longer in semifinal 1
  r.app.eval('syncGames()');
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.finish(0);
  assert.deepEqual(r.server().ffPairs, [['East', 'Midwest'], ['South', 'West']]);
  assert.equal(r.server().bracket.ff[0], null, 'the cleared semifinal winner is cleared for the pool');
  assert.equal(r.server().bracket.South[14], 'S1');
}));

/* The order the simulator found, step by step. The room already has this phone's winner and another phone's (S8)
 * when this phone's save reads it, so the save writes nothing new. The room as the save read it reaches this phone
 * (older than the save: the screen is kept as it is), the save lands, a second final is scored here, and the save's
 * own update arrives before its confirmation. From then on the comparison copy held S8 and the screen did not. */
test('the same through the real order of updates: the save after a save that wrote nothing new keeps the other winner', withTimers(async () => {
  reset();
  const r = bracketRoom();
  fill(r, 0, 'S1');                                      // this phone scores S1
  await r.fire();                                        // save A is on its way
  const read = r.elsewhere(room => {                     // another phone has saved S1 and S8 meanwhile
    room.bracket.South[0] = 'S1'; room.bracket.South[1] = 'S8';
    room.games = [{ id: 'South_0', round: 1, t1: 'S1', t2: 'S16', wid: 'S1' }, { id: 'South_1', round: 1, t1: 'S8', t2: 'S9', wid: 'S8' }];
  });
  r.txs[0].hold = true;
  r.txs[0].go(); await r.flush();                        // save A has read that room
  r.deliver(read);                                       // the same room reaches the screen: older than the save
  for (let n = 0; n < 8 && !r.txs[0].done; n++) { r.txs[0].go(); await r.flush(); }
  assert.equal(r.txs[0].done, true, 'save A is in the room, not confirmed yet');
  fill(r, 2, 'S5');                                      // a second final scored here
  r.deliver(r.now());                                    // save A's own update, before its confirmation
  r.txs[0].release(); await r.flush(); await r.flush();  // the confirmation
  assert.equal(r.app.S.bracket.South[2], 'S5', 'the second final is still on this screen');
  await r.fire();                                        // save B
  for (let i = 1; i < r.txs.length; i++) if (!r.txs[i].done) await r.finish(i);
  assert.equal(r.server().bracket.South[2], 'S5', 'the second final is in the room');
  assert.equal(r.server().bracket.South[1], 'S8', 'and the other phone\'s winner is still there');
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5');
}));

/* Entering the room again resets the mark "changed by hand". Leaving starts the waiting save, so a winner taken back
 * by hand can be on its way, unread, when the phone is back in the room: the mark is read when the save starts. */
test('a winner un-tapped by hand, then Home and straight back before its save has read the room, is still cleared', withTimers(async () => {
  reset();
  const r = bracketRoom();
  r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));
  r.app.S.bracket.South[1] = null;                       // the commissioner takes the winner back
  r.app.eval('_bracketTappedByHand()');
  r.app.eval('syncGames()');
  r.app._debouncedFirestoreWrite();
  r.app.eval('flushFirestoreWrite()');                   // what goHome does first: the waiting save starts
  await r.flush();
  r.app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  r.app.connectToRoom('AAAA');                           // straight back into the same room
  for (let i = 0; i < r.txs.length; i++) if (!r.txs[i].done) await r.finish(i);
  assert.equal(r.txs.length, 1);
  assert.equal(r.server().bracket.South[1], null, 'the correction reaches the room');
  assert.equal(gameIds(r.server()), '');
}));
