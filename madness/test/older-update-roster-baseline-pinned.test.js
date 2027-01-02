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

/* One room update that is OLDER than what this phone is doing: a player a save of this phone is still adding, one it
 * is removing, one removed here that the update brings back. What the screen shows after it, and what the phone then
 * takes as "the room" (the baseline the next save is compared with). A check that changes one operator or one number
 * at a time found 34 changes to these lines that no test noticed. The marks are set directly here and read back
 * after ONE update. No app code changes. */
const get = expr => JSON.parse(vm.runInThisContext('JSON.stringify(' + expr + ')'));
const P1 = { id: 'p1', name: 'Ann', teamIds: [] };
const idsOf = list => (list || []).map(p => p && p.id);
const baseline = () => idsOf(JSON.parse(vm.runInThisContext('_syncBase')).players);
const roomAsKnown = () => get('(_syncedShared.players || []).map(p => p && p.id)');

/* screen: the roster this phone shows; room: the roster the update carries; marks: the save marks, as app code;
 * known: what the phone last took as the room's roster (default: Ann alone); waiting: a save timer is running. */
function oneUpdate({ screen, room, marks, known, waiting }) {
  const r = stampedRoom();
  r.app.S.players = screen.map(id => (id === 'p1' ? P1 : N(id)));
  globalThis.__known = (known || ['p1']).map(id => (id === 'p1' ? P1 : N(id)));
  vm.runInThisContext('_syncedShared = Object.assign({}, _syncedShared, { players: globalThis.__known }); _rosterInFlight = {}; _rosterRemoving = {}; _rosterGone = {}; _refusedAdds = {}; ' +
    (marks || '') + '; _firestoreWriteTimer = ' + (waiting ? '1' : 'null') + ';');
  delete globalThis.__known;
  const snap = r.elsewhere(s => { s.players = room.map(id => (id === 'p1' ? P1 : N(id))); s.ub = !s.ub; });
  let saveArmed;
  try { r.deliver(snap); saveArmed = vm.runInThisContext('!!_firestoreWriteTimer'); } finally { vm.runInThisContext('_firestoreWriteTimer = null;'); }
  return { screen: idsOf(r.app.S.players), baseline: baseline(), roomAsKnown: roomAsKnown(), saveArmed };
}

test('a player a running save is adding stays on the screen and in the baseline, once', withTimers(async () => {
  // a, f: added here, their save is on its way, the update does not have them yet; c: the update has them;
  // x: taken off this screen again; g: removed here before the room showed them, and the update brings them
  const o = oneUpdate({ screen: ['p1', 'a', 'c', 'f'], room: ['p1', 'g', 'c', 'p2'],
    marks: '_rosterInFlight = { a: 1, x: 1, c: 1, f: 2 }; _refusedAdds = { f: 1 }; _rosterGone = { g: 2 }' });
  assert.deepEqual(o.screen, ['p1', 'c', 'p2', 'a', 'f'], 'the room\'s players, then the two still on their way; g stays off');
  assert.deepEqual(get('_rosterInFlight'), { a: 1, f: 2 }, 'c is in the room, x is no longer shown: neither is waited for');
  assert.deepEqual(get('_rosterGone'), { g: 1, x: 3 }, 'x: answered with a removal up to three times; g: once more');
  assert.deepEqual(get('_refusedAdds'), { f: 1 }, 'f is still on this screen: still remembered as a refused add');
  assert.deepEqual(o.baseline, ['p1', 'c', 'p2', 'a', 'f', 'g'], 'the screen\'s roster, and g, so that g counts as removed here');
  assert.deepEqual(o.roomAsKnown, ['p1', 'c', 'p2', 'a', 'f', 'g']);
  assert.equal(o.saveArmed, true, 'the removal of g is sent again');
}));

test('the same with a player this phone is removing: off the screen and out of the baseline', withTimers(async () => {
  const o = oneUpdate({ screen: ['p1', 'a'], room: ['p1', 'g', 'r', 'p2'],
    marks: '_rosterInFlight = { a: 1 }; _rosterRemoving = { r: 1 }; _rosterGone = { g: 3 }' });
  assert.deepEqual(o.screen, ['p1', 'p2', 'a']);
  assert.deepEqual(o.baseline, ['p1', 'p2', 'a', 'g'], 'g is put back, r is not');
  assert.deepEqual(o.roomAsKnown, ['p1', 'p2', 'a', 'g']);
}));

test('a player this phone is removing is kept off the screen only if not shown here and in the update', withTimers(async () => {
  // r: being removed, the update still has them; s: shown here again; t: the update does not have them either
  const o = oneUpdate({ screen: ['p1', 's'], room: ['p1', 'r', 's', 'q'], marks: '_rosterRemoving = { r: 1, s: 1, t: 1 }' });
  assert.deepEqual(o.screen, ['p1', 's', 'q']);
  assert.deepEqual(o.baseline, ['p1', 's', 'q'], 'without r: the removal is on its way, not an edit to send again');
  assert.equal(o.saveArmed, false);
}));

test('the only player of the update, being removed here, is kept off the screen too', withTimers(async () => {
  const o = oneUpdate({ screen: [], room: ['r'], marks: '_rosterRemoving = { r: 1 }' });
  assert.deepEqual(o.screen, []);
  assert.deepEqual(o.baseline, []);
}));

test('a removed player the update brings back: off the screen, kept in the baseline in the room\'s order, counted down', withTimers(async () => {
  // t: being removed here, in neither roster (nothing to keep off the screen)
  const o = oneUpdate({ screen: ['p1'], room: ['p1', 'g', 'p2', 'h'], marks: '_rosterGone = { g: 1, h: 2 }; _rosterRemoving = { t: 1 }' });
  assert.deepEqual(o.screen, ['p1', 'p2']);
  assert.deepEqual(get('_rosterGone'), { h: 1 }, 'g was answered for the last time, h has one more');
  assert.deepEqual(o.baseline, ['p1', 'g', 'p2', 'h'], 'the update itself: each player once, in its order');
  assert.deepEqual(o.roomAsKnown, ['p1', 'g', 'p2', 'h']);
  assert.equal(o.saveArmed, true);
}));

test('with a roster edit still waiting, the baseline takes the update\'s roster without the player being removed', withTimers(async () => {
  // n: added here, not sent yet; r: this phone is removing them, the update still has them
  const o = oneUpdate({ screen: ['p1', 'n'], room: ['p1', 'r', 'q'], marks: '_rosterRemoving = { r: 1 }', waiting: true });
  assert.deepEqual(o.screen.slice().sort(), ['n', 'p1', 'q']);
  assert.deepEqual(o.baseline, ['p1', 'q'], 'not r (its removal is on its way) and not n (never sent: still an edit)');
}));

test('with a roster edit still waiting, a player a running save is adding joins the baseline and the known room', withTimers(async () => {
  // a: its save is on its way; n: added after that, still waiting; q: added on another phone
  const o = oneUpdate({ screen: ['p1', 'a', 'n'], known: ['p1', 'a'], room: ['p1', 'q'], marks: '_rosterInFlight = { a: 1 }', waiting: true });
  assert.deepEqual(o.screen.slice().sort(), ['a', 'n', 'p1', 'q']);
  assert.deepEqual(o.baseline, ['p1', 'q', 'a'], 'a: taking them off again is then an edit; n is not in it');
  assert.deepEqual(o.roomAsKnown, ['p1', 'q', 'a']);
}));

test('the same when that player is the only one on the screen and the update has no players', withTimers(async () => {
  const o = oneUpdate({ screen: ['a'], known: ['p1', 'a'], room: [], marks: '_rosterInFlight = { a: 1 }', waiting: true });
  assert.deepEqual(o.screen, ['a']);
  assert.deepEqual(o.baseline, ['a']);
  assert.deepEqual(o.roomAsKnown, ['a']);
}));

test('with a roster edit still waiting, a known player gone from the update stays known, listed once: still shown here, or taken off here', withTimers(async () => {
  // k1: known, taken off this screen (the edit that waits); k2: known, still shown here (it stays: the update may
  // simply be older than them); k3: known, in the update, not shown here
  const o = oneUpdate({ screen: ['p1', 'k2', 'n'], known: ['p1', 'k1', 'k2', 'k3'], room: ['p1', 'k3'],
    marks: '_lastSnapshotPlayerIds = ["p1", "k1", "k2", "k3"]', waiting: true });
  assert.deepEqual(o.screen, ['p1', 'k2', 'n']);
  assert.deepEqual(get('_lastSnapshotPlayerIds'), ['p1', 'k3', 'k2', 'k1']);
}));

/* A player a CONFIRMED save added is waited for until an update later than the room that save read. */
test('a confirmed add is waited for through an update no later than the room its save read', withTimers(async () => {
  const r = stampedRoom();
  r.app.S.players = [P1, N('a'), N('b'), N('c'), N('d')];
  const snap = r.elsewhere(s => { s.ub = !s.ub; }); // commit time 1001, no new player
  globalThis.__pre = snap.state;
  // a: the update IS the room its save read; b: same commit time, another text (so: later); c: its save read a
  // later room; d: the confirmed save was 4, but save 5 is adding them now
  vm.runInThisContext('_rosterInFlight = { a: 4, b: 4, c: 4, d: 5 }; _rosterGone = {}; _rosterAcked = { ' +
    'a: { no: 4, at: { s: 1001, n: 0 }, pre: globalThis.__pre, bare: 0 }, b: { no: 4, at: { s: 1001, n: 0 }, pre: "another text", bare: 0 }, ' +
    'c: { no: 4, at: { s: 2000, n: 0 }, pre: "a later room", bare: 0 }, d: { no: 4, at: { s: 2000, n: 0 }, pre: "a later room", bare: 0 } };');
  delete globalThis.__pre;
  r.deliver(snap);
  const acked = get('_rosterAcked');
  assert.deepEqual(Object.keys(acked), ['a', 'c'], 'b: the update is later than its save, the room has spoken; d: another save\'s now');
  assert.equal(acked.a.seen, true, 'the room that save read has been shown');
  assert.equal('seen' in acked.c, false);
  assert.deepEqual(get('_rosterInFlight'), { a: 4, c: 4, d: 5 });
  assert.deepEqual(idsOf(r.app.S.players), ['p1', 'a', 'c', 'd'], 'b is not in the room: off the screen');
  vm.runInThisContext('_rosterAcked = {}; _rosterInFlight = {};');
}));

test('an update with no commit time ends that wait only for a player it has', withTimers(async () => {
  const r = stampedRoom();
  r.app.S.players = [P1, N('d'), N('e')];
  vm.runInThisContext('_rosterInFlight = { d: 4, e: 4 }; _rosterGone = {}; _rosterAcked = { d: { no: 4, at: { s: 2000, n: 0 }, pre: "x", bare: 0 }, e: { no: 4, at: { s: 2000, n: 0 }, pre: "x", bare: 0 } };');
  const snap = r.elsewhere(s => { s.players.push(N('d')); });
  r.app._applyRoomSnapshot({ exists: true, data: () => ({ state: snap.state }), metadata: {} });
  const acked = get('_rosterAcked');
  assert.deepEqual(Object.keys(acked), ['e'], 'd is in the room');
  assert.equal(acked.e.bare, 1, 'e: one such update counted');
  assert.deepEqual(get('_rosterInFlight'), { e: 4 });
  assert.deepEqual(idsOf(r.app.S.players), ['p1', 'd', 'e']);
  vm.runInThisContext('_rosterAcked = {}; _rosterInFlight = {};');
}));
