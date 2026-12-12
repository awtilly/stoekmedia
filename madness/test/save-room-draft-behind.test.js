const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Same hand-stepped fake server as roster-edit-keeps-picks.test.js. */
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
      const t = { go: null, done: false };
      txs.push(t);
      const gate = () => new Promise(r => { t.go = r; });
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
  vm.runInThisContext('_serverSeen = null; _recentSent = []; _snapshotSeq = 0; _writeSeq = 0; _keyWriteNo = {}; _inFlight = {}; _rosterInFlight = {}; _rosterGone = {}; _rosterAcked = {}; _rosterRemovedNo = {}; _rosterRemoving = {};');
  vm.runInThisContext('if(typeof _saveSends !== "undefined"){ _saveSends = {}; _saveBuilt = {}; _handedOver = {}; }');
  vm.runInThisContext('if(typeof _addLanded !== "undefined") _addLanded = {};');
  vm.runInThisContext('if(typeof _resendKeys !== "undefined") _resendKeys = {};');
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

/* A phone that saves with no connection, or one on an app build from before the sync fixes, sends its whole copy
 * of the room. Landing after a pick, that copy puts the draft back by one pick: position and rosters, together.
 * The next save from a phone that had been shown the pick (a rename, a setting) then kept the position of its
 * own screen, as the further one, and took the rosters from the room: the draft stood one turn past a team that
 * nobody held, a pick lost without a word. Such a save now sends the draft as the room holds it. */
/** A room in the middle of a draft that this phone has been shown: two players, `cp` picks made. */
const draftRoom = (cp, epoch) => {
  const r = stampedRoom();
  r.deliver(r.elsewhere(room => {
    room.players = [{ id: 'p1', name: 'Ann', teamIds: cp > 0 ? ['t1'] : [] }, { id: 'p2', name: 'Bob', teamIds: cp > 1 ? ['t2'] : [] }];
    room.teams = ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id, seed: i + 1, region: 'South' }));
    room.ds = { order: ['p1', 'p2', 'p2', 'p1'], cp, started: true, complete: false, epoch: epoch || 1 };
  }));
  return r;
};
const rosters = room => room.players.map(p => p.id + ':' + p.teamIds.join(',')).join(' ');
const picked = room => room.players.reduce((n, p) => n + p.teamIds.length, 0);
/** A pick (or an Undo) made on THIS phone: its transaction changed the room and this screen; the room update that
 * would show it here as the room's has not arrived yet, so the draft state counts as changed on this screen. */
const ownDraftChange = (r, fn) => { r.elsewhere(fn); fn(r.app.S); };
const rename = (r, id, name) => { r.app.S.players.find(p => p.id === id).name = name; r.app._debouncedFirestoreWrite(); };

test('a rename after an older whole copy took a pick back does not move the draft past a team nobody holds', withTimers(async () => {
  const r = draftRoom(1);
  ownDraftChange(r, room => { room.players[1].teamIds.push('t2'); room.ds.cp = 2; }); // the second pick, made on this phone
  rename(r, 'p2', 'Bobby');
  await r.fire();                                           // the rename is on its way
  r.elsewhere(room => { room.players[1].teamIds = []; room.ds.cp = 1; }); // an older whole copy lands: the second pick is gone
  await r.finish(0);
  assert.equal(r.server().ds.cp, 1, 'the position is the room\'s');
  assert.equal(rosters(r.server()), 'p1:t1 p2:', 'with the room\'s rosters');
  assert.equal(picked(r.server()), r.server().ds.cp, 'as many teams held as turns taken');
  assert.equal(r.server().players[1].name, 'Bobby', 'and the rename is in the room');
}));

test('a setting changed after an older whole copy took a pick back: the same', withTimers(async () => {
  const r = draftRoom(0);
  ownDraftChange(r, room => { room.players[0].teamIds.push('t1'); room.ds.cp = 1; });
  r.app.S.ub = false; r.app._debouncedFirestoreWrite();
  await r.fire();
  r.elsewhere(room => { room.players[0].teamIds = []; room.ds.cp = 0; });
  await r.finish(0);
  assert.equal(r.server().ds.cp, 0);
  assert.equal(picked(r.server()), 0);
  assert.equal(r.server().ub, false, 'the setting is in the room');
}));

test('an older whole copy that brings back the draft from before an Undo: position and rosters stay together', withTimers(async () => {
  const r = draftRoom(1);
  ownDraftChange(r, room => { room.players[0].teamIds = []; room.ds.cp = 0; room.ds.epoch = 2; }); // an Undo made on this phone
  rename(r, 'p1', 'Annie');
  await r.fire();
  r.elsewhere(room => { room.players[0].teamIds = ['t1']; room.ds.cp = 1; room.ds.epoch = 1; }); // the copy from before the Undo
  await r.finish(0);
  assert.equal(picked(r.server()), r.server().ds.cp, 'as many teams held as turns taken');
  assert.equal(r.server().ds.epoch, 1);
  assert.equal(rosters(r.server()), 'p1:t1 p2:');
  assert.equal(r.server().players[0].name, 'Annie');
}));

test('a pause tapped after an older whole copy took a pick back leaves position and rosters together', withTimers(async () => {
  const r = draftRoom(2);
  r.app.S.ds = Object.assign({}, r.app.S.ds, { timerPaused: true, pausedRemaining: 5000, pickDeadline: null }); // as pauseDraftClock() does
  r.app._debouncedFirestoreWrite();
  await r.fire();
  r.elsewhere(room => { room.players[1].teamIds = []; room.ds.cp = 1; });
  await r.finish(0);
  assert.equal(picked(r.server()), r.server().ds.cp);
  assert.equal(r.server().ds.cp, 1);
}));

test('a room that is not behind is left as before: a pick that lands during a rename stays', withTimers(async () => {
  const r = draftRoom(1);
  rename(r, 'p2', 'Bobby');
  await r.fire();
  r.elsewhere(room => { room.players[1].teamIds.push('t2'); room.ds.cp = 2; });
  await r.finish(0);
  assert.equal(r.server().ds.cp, 2);
  assert.equal(rosters(r.server()), 'p1:t1 p2:t2');
}));

test('_roomDraftBehind: older draft number, or the same number at an earlier pick', () => {
  const app = createApp();
  const behind = app._roomDraftBehind;
  assert.equal(behind({ cp: 1, epoch: 1 }, { cp: 2, epoch: 1 }), true);
  assert.equal(behind({ cp: 5, epoch: 1 }, { cp: 0, epoch: 2 }), true);
  assert.equal(behind({ cp: 2, epoch: 1 }, { cp: 2, epoch: 1 }), false);
  assert.equal(behind({ cp: 0, epoch: 2 }, { cp: 5, epoch: 1 }), false);
  assert.equal(behind({ cp: 1 }, { cp: 1 }), false, 'rooms from before the draft number');
  assert.equal(behind(null, { cp: 1 }), false);
  assert.equal(behind({ cp: 1 }, null), false);
});
