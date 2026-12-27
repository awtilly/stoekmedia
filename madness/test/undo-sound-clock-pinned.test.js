// undoDraft() in js/80-pages.js, in a pool and in the pool kept on the phone: an undo that went through arms the
// "you're on the clock" sound again, one that failed or had nothing to take back does not, and a pick time that is
// not a positive number starts no clock for the player who is back on the clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const T0 = 1800000000000;
let pagesLoaded = false;
function draftApp(st) {
  const app = createApp(JSON.parse(JSON.stringify(st)));
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.firebase = { firestore: { Timestamp: { fromDate: d => ({ ms: d.getTime() }) }, FieldValue: { serverTimestamp: () => 'server-time' } } };
  app.requireAdmin = async () => true;
  app.saveState = () => {};
  app.render = () => {};
  app.stopDraftClock = () => {};
  vm.runInThisContext('_serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
// a pool: the room document and this phone's screen hold the same thing
function room(st) {
  const app = draftApp(st);
  const srv = { state: JSON.stringify(st), updates: [] };
  app.roomId = 'room1';
  app.db = {
    collection: () => ({ doc: () => ({ id: 'room1' }) }),
    runTransaction: async fn => {
      await fn({ get: async () => ({ exists: true, data: () => ({ state: srv.state }) }), update: (r, data) => { srv.updates.push(data); srv.state = data.state; } });
    }
  };
  srv.read = () => JSON.parse(srv.state);
  return { app, srv };
}
function phonePool(st) {
  const app = draftApp(st);
  app.roomId = null;
  return app;
}
const TEAMS = () => ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id.toUpperCase(), seed: i + 1, region: 'East' }));
// Ann has made the first pick (t3); Bob is on the clock; the clock was paused with 5 s left
const state = (dsOver = {}) => ({
  teams: TEAMS(),
  players: [{ id: 'p1', name: 'Ann', teamIds: ['t3'] }, { id: 'p2', name: 'Bob', teamIds: [] }],
  ds: Object.assign({ order: ['p1', 'p2', 'p2', 'p1'], cp: 1, started: true, complete: false, pickDeadline: null, timerDuration: 60, timerPaused: true, pausedRemaining: 5000 }, dsOver)
});
const beeped = () => vm.runInThisContext('_beeped');
async function frozen(fn) {
  const realNow = Date.now, warn = console.warn;
  Date.now = () => T0;
  console.warn = () => {};
  try { await fn(); } finally { Date.now = realNow; console.warn = warn; vm.runInThisContext('_beeped = false'); }
}

test('an undo in a pool that went through arms the on-the-clock sound again and gives a full clock', () => frozen(async () => {
  const { app, srv } = room(state());
  vm.runInThisContext('_beeped = true');
  await app.undoDraft();
  assert.equal(srv.updates.length, 1);
  const s = srv.read();
  assert.equal(s.ds.cp, 0);
  assert.deepEqual(s.players[0].teamIds, []);
  assert.deepEqual(s.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(s.ds.timerPaused, false);
  assert.equal(beeped(), false);
}));

test('an undo in a pool that failed on the connection leaves the sound as it was', () => frozen(async () => {
  const { app, srv } = room(state());
  app.db.runTransaction = async () => { throw new Error('unavailable'); };
  vm.runInThisContext('_beeped = true');
  await app.undoDraft();
  assert.equal(srv.updates.length, 0);
  assert.match(app.__calls.toasts.join('|'), /Undo failed/);
  assert.equal(beeped(), true);
}));

test('an undo in a pool with a pick time below zero starts no clock', () => frozen(async () => {
  const { app, srv } = room(state({ timerDuration: -30 }));
  await app.undoDraft();
  assert.equal(srv.updates.length, 1);
  const ds = srv.read().ds;
  assert.equal(ds.cp, 0);
  assert.equal(ds.pickDeadline, null, 'no deadline in the past');
  assert.equal(ds.timerPaused, true, 'the clock marks are left as they were');
  assert.equal(ds.pausedRemaining, 5000);
}));

test('an undo in a pool without a pick time starts no clock', () => frozen(async () => {
  for (const none of [0, null, undefined]) {
    const { app, srv } = room(state({ timerDuration: none }));
    await app.undoDraft();
    const ds = srv.read().ds;
    assert.equal(ds.cp, 0);
    assert.equal(ds.pickDeadline, null);
    assert.equal(ds.timerPaused, true);
  }
}));

test('pool on this phone: an undo arms the sound again and gives a full clock', () => frozen(async () => {
  const app = phonePool(state());
  vm.runInThisContext('_beeped = true');
  await app.undoDraft();
  assert.equal(app.S.ds.cp, 0);
  assert.deepEqual(app.S.players[0].teamIds, []);
  assert.deepEqual(app.S.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(app.S.ds.timerPaused, false);
  assert.equal(beeped(), false);
}));

test('pool on this phone: with no pick to take back nothing changes, the sound neither', () => frozen(async () => {
  const st = state({ cp: 0 });
  st.players[0].teamIds = [];
  const app = phonePool(st);
  vm.runInThisContext('_beeped = true');
  await app.undoDraft();
  assert.equal(app.S.ds.cp, 0);
  assert.equal(app.S.ds.pickDeadline, null);
  assert.equal(app.S.ds.timerPaused, true);
  assert.equal(beeped(), true);
}));

test('pool on this phone: an undo with a pick time below zero starts no clock', () => frozen(async () => {
  const app = phonePool(state({ timerDuration: -30 }));
  await app.undoDraft();
  assert.equal(app.S.ds.cp, 0);
  assert.equal(app.S.ds.pickDeadline, null);
  assert.equal(app.S.ds.timerPaused, true);
  assert.equal(app.S.ds.pausedRemaining, 5000);
}));
