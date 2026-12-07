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

/* A save that only fills open bracket slots (finals from a score check) and finds no connection used to be handed to
 * Firestore's offline queue as this phone's whole copy of the room. Delivered minutes later it emptied every winner
 * the other phones had saved in the meantime. It is now tried again like any refused save; a setting, or a winner
 * the commissioner CHANGED, still goes the old way. */
test('a finals-only save that finds no connection is not sent as a whole copy; the retry lays it over the room', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'unavailable');
  assert.equal(r.srv.v, before, 'nothing was written while offline');
  assert.equal(r.app.S.bracket.South[0], 'S1', 'the winner stays on this screen');
  r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));   // another phone scores a final meanwhile
  assert.equal(r.app.S.bracket.South[0], 'S1', 'and is kept through an update from another phone');
  mock.timers.tick(130000); await r.flush();          // the retry
  assert.equal(r.txs.length, 2, 'the save is tried again');
  await r.finish(1);
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(r.server().bracket.South[1], 'S8', 'the other phone\'s winner is still in the room');
}));

test('a setting changed with no connection still goes out as the plain write', withTimers(async () => {
  const r = bracketRoom();
  r.set('ub', false);
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'unavailable');
  assert.equal(r.srv.v, before + 1);
  assert.equal(r.server().ub, false);
}));

test('a winner the commissioner changed with no connection still goes out as the plain write', withTimers(async () => {
  const r = bracketRoom();
  r.deliver(fillElsewhere(r, 0, 'S1', 'S1', 'S16'));
  fill(r, 0, 'S16');                                   // the correction
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'unavailable');
  assert.equal(r.srv.v, before + 1);
  assert.equal(r.server().bracket.South[0], 'S16');
}));

/* A winner the commissioner taps by hand is not on any scoreboard this phone could read again: with no connection
 * its save is still handed to the offline queue, which survives the app being closed. */
/** The commissioner's tap on a winner (the harness has no saveState: the save is started here). */
const tap = async (r, gi, id) => { await r.app.advanceTeam('South', gi, id); r.app._debouncedFirestoreWrite(); };
test('a winner tapped by hand into an open slot with no connection still goes out as the plain write', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  await tap(r, 0, 'S1');
  assert.equal(r.app.S.bracket.South[0], 'S1');
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'unavailable');
  assert.equal(r.srv.v, before + 1, 'queued, as before');
  assert.equal(r.server().bracket.South[0], 'S1');
}));

test('once a hand tap is saved, a final scored with no connection is retried again, not queued', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  await tap(r, 0, 'S1');
  await r.fire();
  await r.finish(0);
  r.deliver(r.now());
  assert.equal(r.server().bracket.South[0], 'S1');
  fill(r, 1, 'S8');                                    // a final from a score check
  await r.fire();
  const before = r.srv.v;
  await r.refuse(1, 'unavailable');
  assert.equal(r.srv.v, before, 'nothing was written while offline');
  assert.equal(r.app.S.bracket.South[1], 'S8');
}));

test('a final scored while a hand tap is still unsaved goes out with it as the plain write', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  await tap(r, 0, 'S1');
  fill(r, 1, 'S8');
  await r.fire();
  const before = r.srv.v;
  await r.refuse(0, 'unavailable');
  assert.equal(r.srv.v, before + 1);
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(r.server().bracket.South[1], 'S8');
}));

/* The same on a phone that knows it is offline (navigator.onLine is false): such a save used to be queued at once,
 * before any transaction was tried, so the retry above turned into the queued whole copy on its next try. */
const offline = on => { globalThis.navigator.onLine = !on; };

test('a phone that knows it is offline does not queue a finals-only save either', withTimers(async () => {
  const r = bracketRoom();
  offline(true);
  try {
    fill(r, 0, 'S1');
    const before = r.srv.v;
    await r.fire();
    assert.equal(r.srv.v, before, 'no plain write');
    assert.equal(r.txs.length, 1, 'the save is tried as a transaction');
    await r.refuse(0, 'unavailable');
    assert.equal(r.srv.v, before, 'and nothing is queued when that fails');
    assert.equal(r.app.S.bracket.South[0], 'S1');
    r.deliver(fillElsewhere(r, 1, 'S8', 'S8', 'S9'));
    offline(false);
    mock.timers.tick(130000); await r.flush();
    await r.finish(r.txs.length - 1);
    assert.equal(r.server().bracket.South[0], 'S1');
    assert.equal(r.server().bracket.South[1], 'S8', 'the other phone\'s winner is still in the room');
  } finally { offline(false); }
}));

test('a phone that knows it is offline still queues a setting at once', withTimers(async () => {
  const r = bracketRoom();
  offline(true);
  try {
    r.set('ub', false);
    const before = r.srv.v;
    await r.fire();
    assert.equal(r.txs.length, 0, 'no transaction');
    assert.equal(r.srv.v, before + 1);
    assert.equal(r.server().ub, false);
  } finally { offline(false); }
}));

test('a phone that knows it is offline still queues a winner tapped by hand at once', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  offline(true);
  try {
    await tap(r, 0, 'S1');
    const before = r.srv.v;
    await r.fire();
    assert.equal(r.txs.length, 0, 'no transaction');
    assert.equal(r.srv.v, before + 1);
    assert.equal(r.server().bracket.South[0], 'S1');
  } finally { offline(false); }
}));

/* The hand-tap exception ends when the queued write that carried the tap has reached the room. */
test('once a queued hand tap has landed, a final scored with no connection is retried again', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  await tap(r, 0, 'S1');
  await r.fire();
  await r.refuse(0, 'unavailable');                    // queued, and (in this harness) delivered at once
  assert.equal(r.server().bracket.South[0], 'S1');
  r.deliver(r.now());
  fill(r, 1, 'S8');                                    // a final from a score check
  await r.fire();
  const before = r.srv.v;
  await r.refuse(r.txs.length - 1, 'unavailable');
  assert.equal(r.srv.v, before, 'not queued as a whole copy');
  assert.equal(r.app.S.bracket.South[1], 'S8');
}));

test('a second hand tap made after the first was queued keeps the exception', withTimers(async () => {
  const r = bracketRoom();
  r.app.eval('adminUnlocked = true');
  // the queued write is acknowledged only when the test says so
  let ack = null;
  r.app.db.collection = () => ({ doc: id => ({ id, set: data => new Promise(done => { ack = () => { r.srv.state = data.state; r.srv.v++; done(); }; }) }) });
  await tap(r, 0, 'S1');
  await r.fire();
  await r.refuse(0, 'unavailable');                    // tap 1 is handed to the queue
  const first = ack;
  await tap(r, 1, 'S8');                               // tap 2, not in that write
  first(); await r.flush();
  assert.equal(r.app.eval('_bracketByHand') > 0, true, 'still waiting for tap 2');
}));
