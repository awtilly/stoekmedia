// pickTeam() in a pool (js/80-pages.js): a pick that went through arms the "you're on the clock" sound again, a
// refused pick leaves it alone, and a pick time that is not a positive number starts no clock for the next player.
// These lines could be changed without any test noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const T0 = 1800000000000;
let pagesLoaded = false;
function room(st) {
  const app = createApp(JSON.parse(JSON.stringify(st)));
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.firebase = { firestore: { Timestamp: { fromDate: d => ({ ms: d.getTime() }) }, FieldValue: { serverTimestamp: () => 'server-time' } } };
  app.getMyPlayerId = () => 'p1';
  app.stopDraftClock = () => {};
  app.replayDroppedSnapshot = () => {};
  vm.runInThisContext('adminUnlocked = false; _pickInFlight = false; _serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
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
const TEAMS = () => ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id.toUpperCase(), seed: i + 1, region: 'East' }));
// p1 is on the clock; p2 holds t1; the clock was paused with 5 s left
const state = (dsOver = {}) => ({
  teams: TEAMS(),
  players: [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }],
  ds: Object.assign({ order: ['p1', 'p2', 'p2', 'p1'], cp: 0, started: true, complete: false, pickDeadline: null, timerDuration: 60, timerPaused: true, pausedRemaining: 5000 }, dsOver)
});
const beeped = () => vm.runInThisContext('_beeped');
async function frozen(fn) {
  const realNow = Date.now, warn = console.warn;
  Date.now = () => T0;
  console.warn = () => {};
  try { await fn(); } finally { Date.now = realNow; console.warn = warn; vm.runInThisContext('_beeped = false; _pickInFlight = false;'); }
}

test('a pick in a pool that went through arms the on-the-clock sound again', () => frozen(async () => {
  const { app, srv } = room(state());
  vm.runInThisContext('_beeped = true'); // the sound for this turn has been played
  await app.pickTeam('t3');
  assert.equal(srv.updates.length, 1);
  assert.equal(beeped(), false);
}));

test('a pick in a pool that was refused leaves the sound as it was', () => frozen(async () => {
  const { app, srv } = room(state());
  vm.runInThisContext('_beeped = true');
  await app.pickTeam('t1'); // Bob has it
  assert.equal(srv.updates.length, 0);
  assert.equal(app.__calls.toasts.length, 1);
  assert.equal(beeped(), true, 'no second sound for the same turn');
}));

test('a pick in a pool that failed on the connection leaves the sound as it was', () => frozen(async () => {
  const { app, srv } = room(state());
  app.db.runTransaction = async () => { throw new Error('unavailable'); };
  vm.runInThisContext('_beeped = true');
  await app.pickTeam('t3');
  assert.equal(srv.updates.length, 0);
  assert.match(app.__calls.toasts.join('|'), /Pick failed/);
  assert.equal(beeped(), true);
  assert.equal(vm.runInThisContext('_pickInFlight'), false, 'the next tap is accepted again');
}));

test('a pick time below zero starts no clock for the next player', () => frozen(async () => {
  const { app, srv } = room(state({ timerDuration: -30 }));
  await app.pickTeam('t3');
  assert.equal(srv.updates.length, 1);
  const ds = srv.read().ds;
  assert.equal(ds.cp, 1);
  assert.equal(ds.pickDeadline, null, 'no deadline in the past');
  assert.equal(ds.timerPaused, true, 'the clock marks are left as they were');
  assert.equal(ds.pausedRemaining, 5000);
}));

test('no pick time at all starts no clock for the next player', () => frozen(async () => {
  for (const none of [0, null, undefined]) {
    const { app, srv } = room(state({ timerDuration: none }));
    await app.pickTeam('t3');
    const ds = srv.read().ds;
    assert.equal(ds.cp, 1);
    assert.equal(ds.pickDeadline, null);
    assert.equal(ds.timerPaused, true);
  }
}));
