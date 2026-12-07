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

/* A bracket save lands; before its confirmation reaches this phone, an update from another phone arrives. The finals
 * of the save stay on the screen over that update (the hold: "my save is still to land"). At the confirmation the
 * room as last seen is shown after all, in case that update was already newer than the save. That second look was
 * only taken when the screen still showed exactly the save's bracket; with the other phone's winner laid on top it
 * never did, and a winner the room had lost (the update was another phone's whole copy, written after this save)
 * stayed on this one screen for good, with nothing left to send it. */
/** The save's transaction writes to the room; its confirmation is held back until release(). */
const commitHeld = async (r, i) => {
  r.txs[i].hold = true;
  for (let n = 0; n < 8 && !r.txs[i].done; n++) { r.txs[i].go(); await r.flush(); }
  assert.equal(r.txs[i].done, true);
  return async () => { r.txs[i].release(); await r.flush(); await r.flush(); };
};


/* A bracket save has landed in the room and its confirmation is still on its way. A newer final starts the next
 * save, which takes over the first save's place as "the bracket save on its way", and that save fails (refused, or
 * no connection). Nothing was on its way any more, so a late update of the room from BEFORE the first save took the
 * first save's winners off the screen; the retry then read the empty slots as cleared on purpose and emptied them
 * for everybody. The first save's place is now kept and put back when the newer save fails. */
const lateOlderUpdate = code => withTimers(async () => {
  const r = bracketRoom();
  const before = fillElsewhere(r, 2, 'S5', 'S5', 'S12'); // another phone's final: the room before this phone's first save, not shown to it yet
  fill(r, 0, 'S1');
  await r.fire();
  const release = await commitHeld(r, 0);               // save 1 is in the room, not confirmed
  assert.equal(r.server().bracket.South[0], 'S1');
  assert.equal(r.server().bracket.South[2], 'S5');
  fill(r, 1, 'S8');
  await r.fire();                                       // save 2 starts
  assert.equal(r.txs.length, 2);
  await r.refuse(1, code);                              // and fails
  r.deliver(before);                                    // the late update, older than save 1
  assert.equal(r.app.S.bracket.South[0], 'S1', 'save 1\'s winner stays on the screen');
  assert.equal(r.app.S.bracket.South[1], 'S8', 'and so does the final still to be sent');
  await release();
  for (let n = 0; n < 6 && r.txs.length < 3; n++) { mock.timers.tick(5000); await r.flush(); } // the retry
  if (r.txs.length > 2) await r.finish(2);
  const south = r.server().bracket.South;
  assert.equal(south[0], 'S1', 'the room keeps save 1\'s winner');
  assert.equal(south[2], 'S5', 'and the other phone\'s');
  r.deliver(r.now());
  assert.equal(r.app.S.bracket.South[0], 'S1');
});
test('a refused newer save does not end the hold of an earlier bracket save that is not confirmed yet', lateOlderUpdate());

/* Only the bracket: a setting whose newer save failed is sent again from the screen, as before. */
test('a setting saved twice, the second save refused: the retry sends the newer value', withTimers(async () => {
  const r = bracketRoom();
  r.set('ub', false);
  await r.fire();
  const release = await commitHeld(r, 0);
  r.set('ub', true);
  await r.fire();
  await r.refuse(1);
  await release();
  for (let n = 0; n < 6 && r.txs.length < 3; n++) { mock.timers.tick(5000); await r.flush(); }
  if (r.txs.length > 2) await r.finish(2);
  assert.equal(r.server().ub, true);
  assert.equal(r.app.S.ub, true);
}));

/* The earlier save can fail too, after the newer one has taken its place. Its kept place must go with it: put back
 * later, it would stand for a save that never reached the room. */
test('an earlier bracket save that fails itself is not put back when the newer save fails too', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();                         // save 1 starts and waits
  fill(r, 1, 'S8');
  await r.fire();                         // save 2 starts
  assert.equal(r.txs.length, 2);
  await r.refuse(0);                      // save 1 is refused
  await r.refuse(1);                      // then save 2
  const f = r.app.eval('_inFlight.bracket');
  assert.equal(f === undefined || (f.no !== 1 && f.no !== 2), true, 'neither refused save is left as the bracket save on its way');
}));

/* Three saves deep: the first is confirmed while two newer ones are stacked on its place. Put back after both of
 * those fail, it is a confirmed save, not one still waiting for its confirmation. */
test('an earlier bracket save confirmed under two newer ones comes back as confirmed', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  const release = await commitHeld(r, 0); // save 1 is in the room, not confirmed
  fill(r, 1, 'S8');
  await r.fire();                         // save 2 starts
  fill(r, 2, 'S5');
  await r.fire();                         // save 3 starts
  assert.equal(r.txs.length, 3);
  await release();                        // save 1 is confirmed
  await r.refuse(2);
  await r.refuse(1);
  const f = r.app.eval('_inFlight.bracket');
  assert.equal(!f || f.acked === true, true, 'not left as an unconfirmed save on its way');
  assert.equal(r.app.S.bracket.South[0], 'S1');
}));

/* The place is only given back while the screen still shows the failed save's bracket. Once an update has changed
 * the screen (another phone corrected a winner), the earlier save's hold would keep a bracket on this screen that
 * the room no longer has. */
test('the earlier save is not put back once an update has changed the screen bracket', withTimers(async () => {
  const r = bracketRoom();
  fill(r, 0, 'S1');
  await r.fire();
  await commitHeld(r, 0);                 // save 1 is in the room, not confirmed
  fill(r, 1, 'S8');
  await r.fire();                         // save 2 starts
  assert.equal(r.txs.length, 2);
  r.deliver(r.elsewhere(room => {         // another phone corrects save 1's winner
    room.bracket.South[0] = 'S16';
    room.games = [{ id: 'South_0', round: 1, t1: 'S1', t2: 'S16', wid: 'S16' }];
  }));
  await r.refuse(1);                      // save 2 is refused
  const f = r.app.eval('_inFlight.bracket');
  assert.equal(!!f && f.no === 1 && JSON.stringify(r.app.S.bracket) !== f.v, false, 'save 1 is not back as the bracket save on its way over a screen that moved on');
}));

/* As the first test, with one more final scored on this phone before the newer save fails: the screen is then the
 * failed save's bracket plus a fill, and the earlier save's winner must still survive the late older update. */
test('a refused newer save with another final scored meanwhile: the earlier save keeps its hold', withTimers(async () => {
  const r = bracketRoom();
  const before = fillElsewhere(r, 2, 'S5', 'S5', 'S12'); // the room before this phone's first save, not shown to it yet
  fill(r, 0, 'S1');
  await r.fire();
  const release = await commitHeld(r, 0);               // save 1 is in the room, not confirmed
  fill(r, 1, 'S8');
  await r.fire();                                       // save 2 starts
  assert.equal(r.txs.length, 2);
  r.app.S.bracket.South[3] = 'S4'; r.app.eval('syncGames()'); // a third final, its save not started yet
  await r.refuse(1);                                    // save 2 fails
  r.deliver(before);                                    // the late update, older than save 1
  assert.equal(r.app.S.bracket.South[0], 'S1', 'save 1\'s winner stays on the screen');
  await release();
  for (let n = 0; n < 6 && r.txs.length < 3; n++) { mock.timers.tick(5000); await r.flush(); }
  if (r.txs.length > 2) await r.finish(2);
  assert.equal(r.server().bracket.South[0], 'S1', 'the room keeps save 1\'s winner');
}));
