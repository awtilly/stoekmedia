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
  vm.runInThisContext('_scoreChecks = 0; _bracketByHand = 0; _bracketGivenUp = false; _roomShowOwed = false;');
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

/* A bracket save is given up (refused for good) after its visit is over, with the phone back in the same room. The
 * later visit kept that save's winner on its screen, and nothing sends it again, so the app notes "a bracket save
 * was given up" for the next room update to read. While another save of this phone is still running the room is not
 * shown again at once, and the note stays until that update. It is made only for a bracket save, only after the
 * visit is over, and only with the phone in that room. A line-by-line check found the line unnoticed. */
const run = code => vm.runInThisContext(code);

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
/** A final scored on this phone: the slot is filled, the games list rebuilt, the save started. */
const fill = (r, gi, id) => { r.app.S.bracket.South[gi] = id; r.app.eval('syncGames()'); r.app._debouncedFirestoreWrite(); };
/** Home and straight back into the same room: a new visit. */
const comeBack = r => {
  r.app.db.collection = () => ({ doc: id => ({ id, onSnapshot: () => () => {}, set: async data => { r.srv.state = data.state; r.srv.v++; } }) });
  r.app.connectToRoom('AAAA');
};
/** A setting save that has read the room and stays on its way, then a bracket save behind it. */
const settingThenFinal = async r => {
  r.set('ub', false);
  await r.fire();
  r.txs[0].go(); await r.flush();
  fill(r, 0, 'S1');
  await r.fire();
  assert.equal(r.txs.length, 2);
  r.txs[1].go(); await r.flush();
};

test('a bracket save given up after its visit, another save still running: noted, the room is shown later', withTimers(async () => {
  const r = bracketRoom();
  await settingThenFinal(r);
  comeBack(r);
  r.deliver(r.now());                                 // the new visit is shown the room
  assert.equal(run('_bracketGivenUp'), false);
  await r.refuse(1);
  assert.equal(run('_bracketGivenUp'), true);
  assert.equal(run('_roomShowOwed'), true);
}));

test('a bracket save refused inside its visit is not noted as given up (the screen sends it again)', withTimers(async () => {
  const r = bracketRoom();
  await settingThenFinal(r);
  await r.refuse(1);
  assert.equal(run('_bracketGivenUp'), false);
}));

test('a setting save given up after its visit is not noted as a bracket save', withTimers(async () => {
  const r = bracketRoom();
  r.set('ub', false);
  await r.fire();
  r.txs[0].go(); await r.flush();
  r.set('year', 2028);
  await r.fire();
  assert.equal(r.txs.length, 2);
  r.txs[1].go(); await r.flush();
  comeBack(r);
  r.deliver(r.now());                                 // the new visit is shown the room
  await r.refuse(1);
  assert.equal(run('_bracketGivenUp'), false);
}));
