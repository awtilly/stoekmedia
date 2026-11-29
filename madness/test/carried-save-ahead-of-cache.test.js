const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Same hand-stepped fake server as given-up-save-keeps-earlier-winner.test.js. */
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

/* A score check fills three finals and its save goes out carrying all three. Home and straight back before the save
 * lands; the stored copy the new visit starts from has two of them (the third was filled a moment before leaving).
 * At the first update of the new visit, which is still the room without any of them, the save's record was kept only
 * when the screen showed EXACTLY what the save had sent. One final behind, it was dropped: the update took the two
 * winners off the screen, the save landed all the same, and the next save of this screen went out as a bracket that
 * had cleared them. The pool lost two winners until the next score check. */
const threeFinalsThenHomeAndBack = async behind => {
  const r = bracketRoom();
  fill(r, 0, 'S1'); fill(r, 1, 'S8'); fill(r, 2, 'S5');
  await r.fire();                                   // the save carries all three
  r.txs[0].go(); await r.flush();                   // it has read the room
  comeBack(r, behind);
  r.deliver(r.now());                               // first update of the new visit: the room has none of them yet
  return r;
};

test('a save one final ahead of the stored copy keeps its winners on the screen after Home and back', withTimers(async () => {
  const r = await threeFinalsThenHomeAndBack(south => { south[2] = null; });
  assert.deepEqual(r.app.S.bracket.South.slice(0, 3), ['S1', 'S8', 'S5'], 'the screen shows what the save is carrying');
  assert.equal(gameIds(r.app.S), 'South_0:S1 South_1:S8 South_2:S5', 'and the games list that bracket makes');
  await r.finish(0);
  r.deliver(r.now());
  assert.deepEqual(r.server().bracket.South.slice(0, 3), ['S1', 'S8', 'S5']);
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South);
}));

test('the next final scored after Home and back does not clear the winners of the save that was on its way', withTimers(async () => {
  const r = await threeFinalsThenHomeAndBack(south => { south[2] = null; });
  fill(r, 3, 'S4');                                 // the new visit's score check finds another final
  await r.finish(0);                                // the earlier save lands
  r.deliver(r.now());                               // its update arrives while the new final waits for its save
  await r.fire();
  await r.finish(1);
  r.deliver(r.now());
  assert.deepEqual(r.server().bracket.South.slice(0, 4), ['S1', 'S8', 'S5', 'S4'], 'all four winners are in the room');
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South, 'and on the screen');
  assert.equal(gameIds(r.server()), 'South_0:S1 South_1:S8 South_2:S5 South_3:S4');
}));

/* Unchanged: the stored copy is exactly what the save carries. */
test('a stored copy equal to the save on its way is kept as before', withTimers(async () => {
  const r = await threeFinalsThenHomeAndBack(null);
  assert.deepEqual(r.app.S.bracket.South.slice(0, 3), ['S1', 'S8', 'S5']);
  await r.finish(0);
  r.deliver(r.now());
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South);
  assert.deepEqual(r.server().bracket.South.slice(0, 3), ['S1', 'S8', 'S5']);
}));

/* Unchanged: a stored copy with a winner the save does NOT carry is not "behind" that save; the update is shown. */
test('a stored copy with a winner the save does not carry is not taken for an older copy of it', withTimers(async () => {
  const r = await threeFinalsThenHomeAndBack(south => { south[2] = null; south[3] = 'S4'; });
  assert.deepEqual(r.app.S.bracket.South.slice(0, 4), [null, null, null, null], 'the room is shown, as before');
  await r.finish(0);
  r.deliver(r.now());
  assert.deepEqual(r.app.S.bracket.South, r.server().bracket.South, 'and the save\'s winners arrive with its own update');
}));
