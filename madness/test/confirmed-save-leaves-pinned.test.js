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

/* What a confirmed save leaves behind. A line-by-line check found two lines of it that no test looked at. */
const run = code => vm.runInThisContext(code);
/** A fresh room; the note about refused adds is kept from test to test in one file, so it is emptied here. */
const room = () => { run('_refusedAdds = {};'); return stampedRoom(); };
/** The screen's bracket with a winner in the first South game. */
const withWinner = app => { const br = JSON.parse(JSON.stringify(app.S.bracket)); br.South[0] = 't1'; return br; };

/* Saves refused in a row are counted, and after too many the phone stops retrying. A confirmed save starts the
 * count again at zero. */
test('a confirmed save sets the count of refused saves back to zero', withTimers(async () => {
  const r = room();
  run('_writeRetries = 4;');                           // as after four refused saves in a row
  r.set('ub', false);
  await r.fire();
  await r.finish(0);
  assert.equal(r.server().ub, false);
  assert.equal(run('_writeRetries'), 0);
}));

/* A bracket winner set by hand is remembered until the save that carries the tap is confirmed (until then the
 * bracket goes out as this screen has it). An OLDER save being confirmed says nothing about the tap: neither one
 * that carried no bracket at all, nor one that carried an earlier bracket change. */
test('a hand tap on the bracket is still remembered when an older save without a bracket is confirmed', withTimers(async () => {
  const r = room();
  run('_bracketByHand = 0;');
  r.set('ub', false);
  await r.fire();                                      // save 1 is on its way
  run('_bracketTappedByHand();');                      // the tap: for the save after it
  const mark = run('_bracketByHand');
  assert.equal(mark, run('_writeSeq') + 1);
  await r.finish(0);
  assert.equal(run('_bracketByHand'), mark);
}));

test('a hand tap on the bracket is still remembered when an older save with a bracket change is confirmed', withTimers(async () => {
  const r = room();
  run('_bracketByHand = 0;');
  r.set('bracket', withWinner(r.app)); // not a hand tap (a final filled in by a score check)
  await r.fire();                                      // save 1 carries the bracket
  assert.equal(r.txs.length, 1);
  run('_bracketTappedByHand();');
  const mark = run('_bracketByHand');
  await r.finish(0);
  assert.equal(r.server().bracket.South[0], 't1');
  assert.equal(run('_bracketByHand'), mark);
}));

test('the hand tap is forgotten once the save that carries it is confirmed', withTimers(async () => {
  const r = room();
  run('_bracketByHand = 0;');
  run('_bracketTappedByHand();');
  r.set('bracket', withWinner(r.app));
  await r.fire();
  assert.notEqual(run('_bracketByHand'), 0);
  await r.finish(0);
  assert.equal(run('_bracketByHand'), 0);
}));

/* A save that was refused leaves a note about the players it was adding (it may have landed after all). A later
 * save of this phone that lists them and is confirmed settles it: they are in the room for certain, the note goes. */
test('a confirmed save that lists a player a refused save was adding forgets the refusal', withTimers(async () => {
  const r = room();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.refuse(0);
  assert.deepEqual(run('_refusedAdds'), { n1: true });
  assert.deepEqual(r.app.S.players.map(p => p.id), ['p1', 'n1'], 'still on this screen');
  r.set('ub', false);
  await r.fire();
  assert.equal(r.txs.length, 2);
  await r.finish(1);
  assert.deepEqual(r.server().players.map(p => p.id), ['p1', 'n1']);
  assert.deepEqual(run('_refusedAdds'), {});
}));

/* The adds a confirmed save carried. One still on this screen waits for the room update that shows it (counted
 * from zero: three updates without a time stamp end the wait). One taken off this screen while the save was on its
 * way is no longer "on its way"; it is noted as taken off here, so that the update that brings it does not put it
 * back on the screen. */
test('an add still on the screen at its confirmation waits for its room update, counted from zero', withTimers(async () => {
  const r = room();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.finish(0);
  assert.equal(run('_rosterInFlight.n1'), run('_rosterAcked.n1.no'));
  assert.equal(run('_rosterAcked.n1.bare'), 0);
  assert.equal(run('"n1" in _rosterGone'), false);
}));

test('an add taken off this screen before its confirmation is noted as taken off here', withTimers(async () => {
  const r = room();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  r.txs[0].go(); await r.flush();                      // the save has read the room and built what it writes (p1, n1)
  r.app.S.players = r.app.S.players.filter(p => p.id !== 'n1');
  await r.finish(0);
  assert.equal(run('"n1" in _rosterInFlight'), false);
  assert.equal(run('"n1" in _rosterAcked'), false);
  assert.equal(run('_rosterGone.n1'), 3);
  r.deliver(r.now());                                  // the room, with n1 in it
  assert.deepEqual(r.app.S.players.map(p => p.id), ['p1'], 'n1 does not come back onto this screen');
}));

/* The note is for a save that was refused: it may have landed all the same. A save the busy room never let through
 * (every try lost the race) did not land, and leaves no note. */
test('a save the busy room never let through leaves no refusal note', withTimers(async () => {
  const r = room();
  r.app.S.players = r.app.S.players.concat([N('n1')]);
  r.app._debouncedFirestoreWrite();
  await r.fire();
  await r.refuse(0, 'aborted');
  assert.deepEqual(run('_refusedAdds'), {});
  assert.deepEqual(r.app.S.players.map(p => p.id), ['p1', 'n1'], 'the player stays on this screen');
}));
