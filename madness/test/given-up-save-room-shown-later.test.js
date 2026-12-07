const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Same hand-stepped fake server as given-up-save-keeps-earlier-winner.test.js (one transaction can be refused). */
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

/** The phone goes Home and comes straight back into the same room. The copy the new visit starts from is the phone's
 *  stored copy: `behind` takes off what had only been filled in memory when the phone left. */
const comeBack = (r, behind) => {
  if (behind) { behind(r.app.S.bracket.South); r.app.eval('syncGames()'); }
  r.app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) });
  r.app.connectToRoom('AAAA');
};

/** A winner tapped by hand on the Bracket tab. */
const tap = (r, gi, id) => { vm.runInThisContext('_bracketTappedByHand()'); r.app.S.bracket.South[gi] = id; r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); };
const set = (r, k, v) => { r.app.S[k] = v; r.app._debouncedFirestoreWrite(); };
const refuse = async (r, i, code) => { r.txs[i].fail(code); await r.flush(); await r.flush(); };
const reset = () => vm.runInThisContext('if(typeof _roomShowOwed !== "undefined") _roomShowOwed = false;');

/* A winner is tapped (save 1) and a setting is changed (save 2); Home and straight back while both are on their way.
 * Save 1 is refused for good. Save 2 is still running, so the room is not shown again at that moment: its update is
 * to come. But another phone has made the same setting change meanwhile, so what save 2 writes reads exactly like the
 * update this phone was shown last, and that update is not drawn. The refused winner stayed on this one screen until
 * the next change by anybody in the pool. The room is now shown when save 2 is over. */
const refusedWhileAnotherRuns = async () => {
  reset();
  const r = bracketRoom();
  tap(r, 0, 'S1');
  await r.fire();                                   // save 1: the winner
  r.txs[0].go(); await r.flush();                   // it has read the room
  set(r, 'ub', false);
  await r.fire();                                   // save 2: the setting
  comeBack(r, null);
  r.deliver(r.elsewhere(room => { room.ub = false; })); // the new visit is shown the room: another phone made the same change
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the tapped winner is on the screen while its save is on its way');
  await refuse(r, 0, 'internal');                   // save 1 is given up; save 2 is still running
  return r;
};

test('a winner whose save was given up while another save ran leaves the screen when that save is over', withTimers(async () => {
  const r = await refusedWhileAnotherRuns();
  r.txs[1].hold = true;
  await r.finish(1);                                // save 2 lands: the room reads as it did
  r.deliver(r.now());                               // its update arrives before its confirmation: nothing new to draw
  assert.equal(r.app.S.bracket.South[0], 'S1', 'not redrawn yet');
  r.txs[1].release(); await r.flush(); await r.flush(); // the confirmation: save 2 is over
  r.deliver(r.now());
  assert.equal(r.server().bracket.South[0], null, 'the room never got the winner');
  assert.equal(r.server().ub, false);
  assert.equal(r.app.S.bracket.South[0], null, 'and the screen no longer shows it');
  assert.equal(gameIds(r.app.S), gameIds(r.server()));
  assert.equal(r.app.S.ub, false, 'the setting is kept');
}));

test('the same when the other save is refused as well', withTimers(async () => {
  const r = await refusedWhileAnotherRuns();
  await refuse(r, 1, 'internal');
  r.deliver(r.now());
  assert.equal(r.server().bracket.South[0], null);
  assert.equal(r.app.S.bracket.South[0], null, 'the screen shows the room\'s bracket');
  assert.equal(r.app.S.ub, r.server().ub, 'and the room\'s setting');
}));

/* Unchanged: nothing is given up. Both saves land and the screen is what the room has. */
test('with no save given up both arrive and nothing is redrawn early', withTimers(async () => {
  reset();
  const r = bracketRoom();
  tap(r, 0, 'S1');
  await r.fire();
  r.txs[0].go(); await r.flush();
  set(r, 'ub', false);
  await r.fire();
  comeBack(r, null);
  r.deliver(r.now());
  await r.finish(0);
  assert.equal(r.app.S.bracket.South[0], 'S1', 'still shown while the second save runs');
  await r.finish(1);
  r.deliver(r.now());
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(r.server().ub, false);
  assert.equal(r.app.S.bracket.South[0], 'S1');
  assert.equal(r.app.S.ub, false);
}));
