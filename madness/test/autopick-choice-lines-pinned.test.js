// autoPickHighestSeed() in js/80-pages.js makes the pick when a drafter's clock runs out. Which team it takes,
// for whom, who may trigger it and what it leaves behind could almost all be changed without any test noticing.
// Also here: two lines of the clock's label and of pause / resume.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const T0 = 1800000000000;
let pagesLoaded = false;
function pickApp(stateOverrides) {
  const app = createApp(stateOverrides);
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.firebase = { firestore: { Timestamp: { fromDate: d => ({ ms: d.getTime() }) }, FieldValue: { serverTimestamp: () => 'server-time' } } };
  app.playTimerBeep = () => {};
  app.triggerHaptic = () => {};
  app.getMyPlayerId = () => 'p1';
  vm.runInThisContext('adminUnlocked = false; _serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
const setAdmin = v => vm.runInThisContext('adminUnlocked = ' + v);

// the room document as the server holds it; `state` may be removed to stand for a document without one
function fakeRoom(app, state) {
  const srv = { exists: true, state: state === undefined ? undefined : JSON.stringify(state), updates: [] };
  const ref = { id: 'room1' };
  app.roomId = 'room1';
  app.db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: async fn => {
      await fn({
        get: async () => ({ exists: srv.exists, data: () => ({ state: srv.state }) }),
        update: (r, data) => { assert.equal(r, ref); srv.updates.push(data); srv.state = data.state; }
      });
    }
  };
  srv.read = () => JSON.parse(srv.state);
  return srv;
}
// fixed clock, and a setTimeout that only records (a failed auto-pick asks for a retry that way)
async function frozen(fn) {
  const realNow = Date.now, realST = globalThis.setTimeout, warn = console.warn;
  const timeouts = [];
  Date.now = () => T0;
  globalThis.setTimeout = (f, ms) => { timeouts.push(ms); return timeouts.length; };
  console.warn = () => {};
  try { await fn(timeouts); } finally { Date.now = realNow; globalThis.setTimeout = realST; console.warn = warn; }
}
const TEAMS = () => [{ id: 't3', name: 'Cal', seed: 3, region: 'East' }, { id: 't1', name: 'Arizona', seed: 1, region: 'East' }, { id: 't2', name: 'Baylor', seed: 2, region: 'West' }];
const roomState = (over = {}) => ({
  teams: TEAMS(),
  players: [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }],
  ds: Object.assign({ order: ['p1', 'p2', 'p2', 'p1'], cp: 0, started: true, complete: false, pickDeadline: { seconds: 5 }, timerDuration: 60 }, over.ds || {})
});

test('in a pool: the best seed nobody has goes to the player on the clock, and the next clock starts', () => frozen(async timeouts => {
  const app = pickApp();
  const srv = fakeRoom(app, roomState());
  await app.autoPickHighestSeed(5);
  assert.equal(srv.updates.length, 1);
  assert.equal(srv.updates[0].updatedAt, 'server-time');
  const s = srv.read();
  assert.deepEqual(s.players, [{ id: 'p1', name: 'Ann', teamIds: ['t2'] }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }], 'seed 1 is taken: seed 2, not seed 3');
  assert.equal(s.ds.cp, 1);
  assert.equal(s.ds.complete, false);
  assert.deepEqual(s.ds.pickDeadline, { ms: T0 + 60000 }, 'a full clock for the next player');
  assert.equal(s.ds.timerPaused, false);
  assert.deepEqual(app.__calls.toasts, ['Auto-picked: Baylor']);
  assert.equal(timeouts.length, 0, 'no retry asked for');
}));

test('in a pool: a one-second clock is still a clock; the last pick ends the draft', () => frozen(async () => {
  const a = pickApp();
  const one = fakeRoom(a, roomState({ ds: { timerDuration: 1 } }));
  await a.autoPickHighestSeed(5);
  assert.deepEqual(one.read().ds.pickDeadline, { ms: T0 + 1000 });

  const b = pickApp();
  const st = roomState({ ds: { order: ['p2', 'p1'], cp: 1 } });
  st.teams = [{ id: 't9', seed: 9, region: 'East' }]; // one team left, and it has no name
  const last = fakeRoom(b, st);
  await b.autoPickHighestSeed(5);
  const s = last.read();
  assert.deepEqual(s.players[0].teamIds, ['t9'], 'a single team left is picked');
  assert.equal(s.ds.cp, 2);
  assert.equal(s.ds.complete, true);
  assert.equal(s.ds.pickDeadline, null);
  assert.deepEqual(b.__calls.toasts, ['Auto-picked: Unknown']);
}));

test('in a pool: nothing is picked for a finished or unstarted draft, a missing room, or with no team left', () => frozen(async timeouts => {
  const cases = {
    'finished': roomState({ ds: { complete: true } }),
    'not started': roomState({ ds: { started: false } }),
    'no team left': Object.assign(roomState(), { teams: [{ id: 't1', name: 'Arizona', seed: 1, region: 'East' }] }),
    'the player on the clock is not in the pool': Object.assign(roomState(), { players: [{ id: 'p2', name: 'Bob', teamIds: ['t1'] }] }),
    'a document without a state': undefined
  };
  for (const name of Object.keys(cases)) {
    const app = pickApp();
    const srv = fakeRoom(app, cases[name]);
    await app.autoPickHighestSeed(5);
    assert.equal(srv.updates.length, 0, name);
    assert.deepEqual(app.__calls.toasts, [], name);
    assert.equal(timeouts.length, 0, name + ': and it is not an error to retry');
  }
  const gone = pickApp();
  const srv = fakeRoom(gone, roomState());
  srv.exists = false;
  await gone.autoPickHighestSeed(5);
  assert.equal(srv.updates.length, 0, 'the room is gone');
  assert.equal(timeouts.length, 0);
}));

test('in a pool: only the phone of the player on the clock, or an unlocked commissioner, makes the pick', () => frozen(async () => {
  const other = pickApp();
  other.getMyPlayerId = () => 'p2';
  const a = fakeRoom(other, roomState());
  await other.autoPickHighestSeed(5);
  assert.equal(a.updates.length, 0, 'another player\'s phone stands by');

  const admin = pickApp();
  admin.getMyPlayerId = () => 'p2';
  setAdmin(true);
  const b = fakeRoom(admin, roomState());
  await admin.autoPickHighestSeed(5);
  setAdmin(false);
  assert.deepEqual(b.read().players[0].teamIds, ['t2'], 'the commissioner\'s phone picks FOR the player on the clock');
  assert.deepEqual(b.read().players[1].teamIds, ['t1']);
}));

const localState = (dsOver = {}) => ({
  teams: TEAMS(),
  players: [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }],
  ds: Object.assign({ order: ['p1', 'p2', 'p2', 'p1'], cp: 0, started: true, complete: false, pickDeadline: T0, timerDuration: 60 }, dsOver)
});

test('in the pool kept on the phone: the same choice, saved and drawn', () => frozen(async () => {
  const app = pickApp(localState());
  await app.autoPickHighestSeed(null);
  assert.deepEqual(app.S.players.map(p => p.teamIds), [['t2'], ['t1']]);
  assert.equal(app.S.ds.cp, 1);
  assert.equal(app.S.ds.complete, false);
  assert.deepEqual(app.S.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(app.S.ds.timerPaused, false);
  assert.deepEqual(app.__calls.toasts, ['Auto-picked: Baylor']);
  assert.equal(app.__calls.saveState, 1);
  assert.equal(app.__calls.render, 1);

  const one = pickApp(localState({ timerDuration: 1 }));
  await one.autoPickHighestSeed(null);
  assert.deepEqual(one.S.ds.pickDeadline, { ms: T0 + 1000 });
}));

test('in the pool kept on the phone: the last pick ends the draft; a finished draft or an empty list is left alone', () => frozen(async () => {
  const st = localState({ order: ['p2', 'p1'], cp: 1 });
  st.teams = [{ id: 't1', name: 'Arizona', seed: 1, region: 'East' }, { id: 't9', seed: 9, region: 'East' }];
  const app = pickApp(st);
  await app.autoPickHighestSeed(null);
  assert.deepEqual(app.S.players[0].teamIds, ['t9']);
  assert.equal(app.S.ds.cp, 2);
  assert.equal(app.S.ds.complete, true);
  assert.equal(app.S.ds.pickDeadline, null);
  assert.deepEqual(app.__calls.toasts, ['Auto-picked: Unknown']);

  await app.autoPickHighestSeed(null); // finished now
  assert.equal(app.S.ds.cp, 2);
  assert.equal(app.__calls.saveState, 1);

  const none = localState();
  none.teams = [{ id: 't1', name: 'Arizona', seed: 1, region: 'East' }];
  const empty = pickApp(none);
  await empty.autoPickHighestSeed(null);
  assert.equal(empty.S.ds.cp, 0, 'no team left: no pick');
  assert.equal(empty.__calls.saveState, 0);
}));

test('the clock label counts whole seconds, and the line beside the player\'s name is written once per second', () => frozen(async () => {
  const app = pickApp({ ds: { order: ['p2'], cp: 0, started: true, complete: false, pickDeadline: T0 + 1001000, timerPaused: false } });
  app.getMyPlayerId = () => 'p9';
  const turn = { writes: 0, _t: '' };
  Object.defineProperty(turn, 'textContent', { get() { return turn._t; }, set(v) { turn.writes++; turn._t = v; } });
  const timer = { textContent: '', className: '' };
  app.document = { addEventListener() {}, getElementById: id => (id === 'draft-timer' ? timer : null), querySelector: s => (s === '.js-turn-timer' ? turn : null) };
  app.updateDraftClock();
  assert.equal(timer.textContent, '16:41', '1,001 seconds');
  assert.equal(turn.textContent, ' · 16:41');
  assert.equal(turn.writes, 1);
  app.updateDraftClock();
  assert.equal(turn.writes, 1, 'the same second again: not written again');
}));

test('pausing a clock that has already run out keeps 0 left; resuming with nothing kept gives a full clock', () => frozen(async () => {
  const app = pickApp({ ds: { order: ['p1', 'p2'], cp: 0, started: true, complete: false, pickDeadline: T0 - 3000, timerPaused: false, timerDuration: 45 } });
  app.stopDraftClock = () => {};
  app.startDraftClock = () => {};
  await app.pauseDraftClock();
  assert.equal(app.S.ds.timerPaused, true);
  assert.equal(app.S.ds.pausedRemaining, 0);
  assert.equal(app.S.ds.pickDeadline, null);
  app.S.ds.pausedRemaining = null;
  await app.resumeDraftClock();
  assert.deepEqual(app.S.ds.pickDeadline, { ms: T0 + 45000 });
  assert.equal(app.S.ds.timerPaused, false);
}));
