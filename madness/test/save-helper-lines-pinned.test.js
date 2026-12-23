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

/* Lines of the save code a one-operator check still found unnoticed. No app code changes. */
const get = expr => JSON.parse(vm.runInThisContext('JSON.stringify(' + expr + ')'));

test('a save refused after Home leaves the "nothing to send" mark alone; refused in the room it clears it', withTimers(async () => {
  const away = stampedRoom();
  away.set('ub', false);
  await away.fire();                                   // the save is on its way
  const sent = get('_sharedAtSync');
  assert.equal(typeof sent, 'string');
  away.app.roomId = null;                              // Home: no room on the screen
  await away.refuse(0);
  assert.equal(get('_sharedAtSync'), sent, 'the mark belongs to what is on the screen now, not to the refused save');

  const here = stampedRoom();
  here.set('ub', false);
  await here.fire();
  await here.refuse(0);
  assert.equal(get('_sharedAtSync'), null, 'still in the room: the same screen is sent again');
}));

/* Which running save a failed save's added player is handed to. */
const heir = (running, sends, built, id, writeNo) => {
  globalThis.__h = { running, sends, built };
  try { return vm.runInThisContext('_savesRunning = globalThis.__h.running; _saveSends = globalThis.__h.sends; _saveBuilt = globalThis.__h.built; _addHeir(' + JSON.stringify(id) + ', ' + writeNo + ')'); }
  finally { delete globalThis.__h; vm.runInThisContext('_savesRunning = {}; _saveSends = {}; _saveBuilt = {};'); }
};
const all = (nos, id) => Object.fromEntries(nos.map(n => [n, [id]]));

test('a failed add goes to the earliest other running save that lists the player and has not built its roster', () => {
  stampedRoom();
  const running = { 2: true, 3: true, 5: true, 7: true, 9: true, 11: true };
  const sends = Object.assign(all([2, 3, 5, 7, 9], 'h'), { 11: ['someone else'] });
  // 2: built, no list kept; 3: built without the player; 5: built with the player; 7 and 9: not built yet
  assert.equal(heir(running, sends, { 2: true, 3: ['x'], 5: ['h'] }, 'h', 1), 7);
  assert.equal(heir(running, sends, { 2: true, 3: ['x'], 5: ['h'] }, 'h', 7), 9, 'never the failed save itself');
  assert.equal(heir({ 12: true, 7: true, 30: true }, all([12, 7, 30], 'h'), {}, 'h', 1), 7, 'the earliest by number');
});

test('with every such save built: the earliest whose roster has the player; failing that, the earliest of them', () => {
  stampedRoom();
  const running = { 2: true, 3: true, 5: true, 7: true };
  const sends = all([2, 3, 5, 7], 'h');
  assert.equal(heir(running, sends, { 2: true, 3: ['x'], 5: ['h'], 7: ['h'] }, 'h', 1), 5);
  assert.equal(heir(running, sends, { 2: ['x'], 3: ['y'], 5: ['z'], 7: ['w'] }, 'h', 1), 2);
  assert.equal(heir(running, { 2: ['x'] }, {}, 'h', 1), undefined, 'no running save lists the player');
});

/* A handed-over player the heir did not write. */
function handedOver(marks) {
  const r = stampedRoom();
  r.app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, N('h')];
  globalThis.__roster = [{ id: 'p1', name: 'Ann', teamIds: [] }, N('h'), N('q'), null];
  vm.runInThisContext('{ const b = JSON.parse(_syncBase); b.players = globalThis.__roster; _syncBase = JSON.stringify(b); } _syncedShared = Object.assign({}, _syncedShared, { players: globalThis.__roster.slice() }); ' +
    '_sharedAtSync = "x"; _rosterInFlight = { h: 4 }; _handedOver = { h: 4 }; _savesRunning = {}; _saveSends = {}; _saveBuilt = {}; ' + (marks || '') + '; _resendHandedOver("h");');
  delete globalThis.__roster;
  const out = { base: JSON.parse(vm.runInThisContext('_syncBase')).players.map(p => p && p.id), known: get('_syncedShared && (_syncedShared.players || []).map(p => p && p.id)'),
    mark: get('_sharedAtSync'), armed: vm.runInThisContext('!!_firestoreWriteTimer'), handed: get('_handedOver'), flying: get('_rosterInFlight') };
  vm.runInThisContext('_firestoreWriteTimer = null; _handedOver = {}; _rosterInFlight = {}; _savesRunning = {}; _saveSends = {};');
  return out;
}

test('a handed-over player no running save lists any more leaves the baseline, alone, and a save is armed', withTimers(async () => {
  const o = handedOver();
  assert.deepEqual(o.base, ['p1', 'q', null], 'only that player is taken out');
  assert.deepEqual(o.known, ['p1', 'q', null]);
  assert.equal(o.mark, null);
  assert.equal(o.armed, true);
  assert.deepEqual(o.handed, {});
}));

test('the same on a phone with no known room yet: the save is still armed', withTimers(async () => {
  const o = handedOver('_syncedShared = null');
  assert.deepEqual(o.base, ['p1', 'q', null]);
  assert.equal(o.known, null);
  assert.equal(o.armed, true);
}));

test('a handed-over player another running save still lists is passed on to that save, the baseline untouched', withTimers(async () => {
  const o = handedOver('_savesRunning = { 6: true }; _saveSends = { 6: ["h"] }');
  assert.deepEqual(o.handed, { h: 6 });
  assert.deepEqual(o.flying, { h: 6 });
  assert.deepEqual(o.base, ['p1', 'h', 'q', null]);
  assert.equal(o.mark, 'x');
  assert.equal(o.armed, false);
}));

/* What a save of an earlier visit knows of the roster when it lands after the phone came back. */
test('a save of an earlier visit knows the players shown since only in the same room, once the room has been shown', () => {
  const r = stampedRoom();
  const since = (code, atExit) => { globalThis.__a = atExit; try { return vm.runInThisContext('_knownSince(globalThis.__a, ' + JSON.stringify(code) + ')'); } finally { delete globalThis.__a; } };
  vm.runInThisContext('_knownEver = ["k"]; _lastSnapshotPlayerIds = ["p1"];');
  assert.deepEqual(since('AAAA', ['a']), ['a', 'k', 'p1']);
  assert.deepEqual(since('AAAA', undefined), ['k', 'p1']);
  assert.deepEqual(since('BBBB', ['a']), ['a'], 'another room is on the screen');
  vm.runInThisContext('_lastSnapshotPlayerIds = null;');
  assert.deepEqual(since('AAAA', ['a']), ['a'], 'the room has not been shown on this visit yet');
  r.app.roomId = null;
  vm.runInThisContext('_lastSnapshotPlayerIds = ["p1"];');
  assert.deepEqual(since(null, ['a']), ['a'], 'Home: no room on the screen');
  vm.runInThisContext('_knownEver = [];');
});

/* A save the server sends back as "aborted" after the phone went Home is run again by the save itself. */
test('a save sent back as "aborted" after Home is run once more, and not a third time once that run has landed', withTimers(async () => {
  const r = stampedRoom();
  r.set('ub', false);
  await r.fire();                                      // the save is on its way
  r.app.roomId = null;                                 // Home
  await r.refuse(0, 'aborted');
  assert.equal(r.txs.length, 2, 'run again');
  await r.finish(1);
  await r.flush(); await r.flush();
  assert.equal(r.server().ub, false, 'the second run landed');
  assert.equal(r.txs.length, 2, 'and the save is over');
  assert.deepEqual(get('Object.keys(_savesRunning)'), []);
}));

/* "Show the room again once the running save is over" (owed by a given-up save of an earlier visit) is for the room
 * that save belongs to, while it is on the screen. */
test('a room owed a fresh showing is not drawn over the page when the phone is Home or in another pool by then', withTimers(async () => {
  for (const now of [null, 'BBBB']) {
    const r = stampedRoom();
    r.set('ub', false);
    await r.fire();                                    // a save of this room is running
    r.app.roomId = now;                                // Home, or another pool
    r.app.S.year = 1999;                               // what that page shows
    vm.runInThisContext('_roomShowOwed = true;');
    await r.finish(0);
    await r.flush();
    assert.equal(get('_roomShowOwed'), false, 'settled when the save is over');
    assert.equal(r.app.S.year, 1999, 'the page now on the screen is left as it is');
  }
}));
