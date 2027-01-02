// pickTeam() and undoDraft() in js/80-pages.js, in a pool and in the pool kept on the phone: who gets the team,
// when a pick is refused, where the draft stands afterwards and what the next clock is. Most of these lines
// could be changed without any test noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const T0 = 1800000000000;
let pagesLoaded = false;
function draftApp(stateOverrides) {
  const app = createApp(stateOverrides);
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.firebase = { firestore: { Timestamp: { fromDate: d => ({ ms: d.getTime() }) }, FieldValue: { serverTimestamp: () => 'server-time' } } };
  app.getMyPlayerId = () => 'p1';
  app.clockStops = 0;
  app.stopDraftClock = () => { app.clockStops++; };
  app.replayDroppedSnapshot = () => {};
  vm.runInThisContext('adminUnlocked = false; _pickInFlight = false; _serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
const setAdmin = v => vm.runInThisContext('adminUnlocked = ' + v);
const TEAMS = () => ['t1', 't2', 't3', 't4'].map((id, i) => ({ id, name: id.toUpperCase(), seed: i + 1, region: 'East' }));
// p1 is on the clock and has no team list yet; p2 holds t1; the clock was paused with 5 s left
const state = (dsOver = {}, players) => ({
  teams: TEAMS(),
  players: players || [{ id: 'p1', name: 'Ann' }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }],
  ds: Object.assign({ order: ['p1', 'p2', 'p2', 'p1'], cp: 0, started: true, complete: false, pickDeadline: null, timerDuration: 60, timerPaused: true, pausedRemaining: 5000 }, dsOver)
});
// a pool: the room document and this phone's screen hold the same thing
function room(st) {
  const app = draftApp(JSON.parse(JSON.stringify(st)));
  const srv = { exists: true, state: JSON.stringify(st), updates: [] };
  const ref = { id: 'room1' };
  app.roomId = 'room1';
  app.db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: async fn => {
      await fn({ get: async () => ({ exists: srv.exists, data: () => ({ state: srv.state }) }), update: (r, data) => { srv.updates.push(data); srv.state = data.state; } });
    }
  };
  srv.read = () => JSON.parse(srv.state);
  return { app, srv };
}
async function frozen(fn) {
  const realNow = Date.now, warn = console.warn;
  Date.now = () => T0;
  console.warn = () => {};
  try { await fn(); } finally { Date.now = realNow; console.warn = warn; setAdmin(false); }
}

test('a pick in a pool: the team goes to the player on the clock and the next player gets a full, running clock', () => frozen(async () => {
  const { app, srv } = room(state());
  await app.pickTeam('t3');
  assert.deepEqual(app.__calls.toasts, []);
  assert.equal(srv.updates.length, 1);
  const s = srv.read();
  assert.deepEqual(s.players.map(p => p.teamIds), [['t3'], ['t1']]);
  assert.equal(s.ds.cp, 1);
  assert.equal(s.ds.complete, false);
  assert.deepEqual(s.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(s.ds.timerPaused, false);
  assert.equal(s.ds.pausedRemaining, null);
  assert.equal(vm.runInThisContext('_pickInFlight'), false, 'the next tap is accepted again');

  const one = room(state({ timerDuration: 1 }));
  await one.app.pickTeam('t3');
  assert.deepEqual(one.srv.read().ds.pickDeadline, { ms: T0 + 1000 }, 'a one-second clock is a clock');
}));

test('a pick in a pool: the last pick ends the draft', () => frozen(async () => {
  const { app, srv } = room(state({ order: ['p2', 'p1'], cp: 1 }));
  await app.pickTeam('t2');
  const s = srv.read();
  assert.deepEqual(s.players[0].teamIds, ['t2']);
  assert.equal(s.ds.cp, 2);
  assert.equal(s.ds.complete, true);
  assert.equal(s.ds.pickDeadline, null);
}));

test('a pick in a pool is refused, with a message and nothing written, in six cases', () => frozen(async () => {
  const cases = [
    ['the draft is over', state({ complete: true }), 't3', 'p1'],
    ['the draft has not started', state({ started: false }), 't3', 'p1'],
    ['it is another player\'s turn', state(), 't3', 'p2'],
    ['the team is taken', state(), 't1', 'p1'],
    ['the player on the clock is not in the pool', state({}, [{ id: 'p2', name: 'Bob', teamIds: ['t1'] }]), 't3', 'p1']
  ];
  const said = [];
  for (const [name, st, tid, me] of cases) {
    const { app, srv } = room(st);
    app.getMyPlayerId = () => me;
    await app.pickTeam(tid);
    assert.equal(srv.updates.length, 0, name);
    assert.equal(app.__calls.toasts.length, 1, name);
    said.push(app.__calls.toasts[0]);
  }
  assert.equal(new Set(said).size, said.length, 'each case has its own message: ' + said.join(' | '));
  const gone = room(state());
  gone.srv.exists = false;
  await gone.app.pickTeam('t3');
  assert.equal(gone.srv.updates.length, 0);
  assert.deepEqual(gone.app.__calls.toasts, ['Room not found']);
}));

test('a pick in a pool: an unlocked commissioner picks for the player on the clock', () => frozen(async () => {
  const { app, srv } = room(state());
  app.getMyPlayerId = () => 'p2';
  setAdmin(true);
  await app.pickTeam('t3');
  assert.deepEqual(srv.read().players.map(p => p.teamIds), [['t3'], ['t1']]);
}));

test('a pick in the pool kept on the phone: the same result, saved and drawn', () => frozen(async () => {
  const app = draftApp(state());
  await app.pickTeam('t3');
  assert.deepEqual(app.S.players.map(p => p.teamIds), [['t3'], ['t1']]);
  assert.equal(app.S.ds.cp, 1);
  assert.equal(app.S.ds.complete, false);
  assert.deepEqual(app.S.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(app.S.ds.timerPaused, false);
  assert.equal(app.S.ds.pausedRemaining, null);
  assert.equal(app.__calls.saveState, 1);
  assert.equal(app.__calls.render, 1);
  assert.equal(app.clockStops, 0);

  const one = draftApp(state({ timerDuration: 1 }));
  await one.pickTeam('t3');
  assert.deepEqual(one.S.ds.pickDeadline, { ms: T0 + 1000 });

  const last = draftApp(state({ order: ['p2', 'p1'], cp: 1 }));
  await last.pickTeam('t2');
  assert.equal(last.S.ds.cp, 2);
  assert.equal(last.S.ds.complete, true);
  assert.equal(last.S.ds.pickDeadline, null);
  assert.equal(last.clockStops, 1, 'the draft is over: the clock is stopped');
}));

test('a pick in the pool kept on the phone is refused when it is not your turn, the team is taken or the draft is over', () => frozen(async () => {
  const turn = draftApp(state());
  turn.getMyPlayerId = () => 'p2';
  await turn.pickTeam('t3');
  assert.equal(turn.S.ds.cp, 0);
  assert.equal(turn.__calls.toasts.length, 1);
  assert.equal(turn.__calls.saveState, 0);
  setAdmin(true);
  await turn.pickTeam('t3');
  setAdmin(false);
  assert.deepEqual(turn.S.players.map(p => p.teamIds), [['t3'], ['t1']], 'an unlocked commissioner picks for the player on the clock');

  const taken = draftApp(state());
  await taken.pickTeam('t1');
  assert.equal(taken.S.ds.cp, 0);
  assert.equal(taken.__calls.toasts.length, 1);

  const over = draftApp(state({ complete: true }));
  await over.pickTeam('t3');
  assert.equal(over.S.ds.cp, 0);
  assert.equal(over.__calls.saveState, 0);
}));

const picked = (dsOver = {}) => state(Object.assign({ order: ['p1', 'p2'], cp: 2, complete: true, timerPaused: true, pausedRemaining: 5000 }, dsOver), [{ id: 'p1', name: 'Ann', teamIds: ['t2'] }, { id: 'p2', name: 'Bob', teamIds: ['t1'] }]);

test('undo in a pool: the last pick comes back, the draft is open again and that player gets a full clock', () => frozen(async () => {
  const { app, srv } = room(picked());
  await app.undoDraft();
  assert.deepEqual(app.__calls.toasts, []);
  assert.equal(srv.updates.length, 1);
  const s = srv.read();
  assert.deepEqual(s.players.map(p => p.teamIds), [['t2'], []]);
  assert.equal(s.ds.cp, 1);
  assert.equal(s.ds.complete, false);
  assert.deepEqual(s.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(s.ds.timerPaused, false);
  assert.equal(s.ds.pausedRemaining, null);

  const one = room(picked({ timerDuration: 1 }));
  await one.app.undoDraft();
  assert.deepEqual(one.srv.read().ds.pickDeadline, { ms: T0 + 1000 });

  const first = room(picked({ cp: 1, complete: false }));
  await first.app.undoDraft();
  assert.equal(first.srv.read().ds.cp, 0, 'the very first pick can be taken back');
  assert.deepEqual(first.srv.read().players[0].teamIds, []);
}));

test('undo in a pool writes nothing before the first pick, or when the room is gone', () => frozen(async () => {
  const none = room(picked({ cp: 0, complete: false }));
  await none.app.undoDraft();
  assert.equal(none.srv.updates.length, 0);
  const gone = room(picked());
  gone.srv.exists = false;
  await gone.app.undoDraft();
  assert.equal(gone.srv.updates.length, 0);
  const shut = room(picked());
  shut.app.requireAdmin = async () => false;
  await shut.app.undoDraft();
  assert.equal(shut.srv.updates.length, 0, 'without the admin PIN nothing is taken back');
}));

test('undo in the pool kept on the phone: the same, saved and drawn; nothing before the first pick', () => frozen(async () => {
  const app = draftApp(picked());
  await app.undoDraft();
  assert.deepEqual(app.S.players.map(p => p.teamIds), [['t2'], []]);
  assert.equal(app.S.ds.cp, 1);
  assert.equal(app.S.ds.complete, false);
  assert.deepEqual(app.S.ds.pickDeadline, { ms: T0 + 60000 });
  assert.equal(app.S.ds.timerPaused, false);
  assert.equal(app.S.ds.pausedRemaining, null);
  assert.equal(app.__calls.saveState, 1);

  const one = draftApp(picked({ timerDuration: 1 }));
  await one.undoDraft();
  assert.deepEqual(one.S.ds.pickDeadline, { ms: T0 + 1000 });

  const none = draftApp(picked({ cp: 0, complete: false }));
  await none.undoDraft();
  assert.equal(none.S.ds.cp, 0);
  assert.equal(none.__calls.saveState, 0);
}));

test('a pick in a pool: a second tap while the first is on its way is ignored; a failure without a message says "try again"', () => frozen(async () => {
  const { app, srv } = room(state());
  const run = app.db.runTransaction;
  let during = null;
  app.db.runTransaction = async fn => { during = vm.runInThisContext('_pickInFlight'); await app.pickTeam('t4'); return run(fn); };
  await app.pickTeam('t3');
  assert.equal(during, true, 'marked as under way while the save runs');
  assert.equal(srv.updates.length, 1, 'the second tap wrote nothing');
  assert.deepEqual(srv.read().players[0].teamIds, ['t3']);

  const bad = room(state());
  bad.app.db.runTransaction = async () => { throw new Error('unavailable'); };
  await bad.app.pickTeam('t3');
  assert.equal(bad.app.__calls.toasts.length, 1);
  assert.match(bad.app.__calls.toasts[0], /try again/);
  assert.equal(vm.runInThisContext('_pickInFlight'), false, 'and the next tap is accepted');
}));

test('undo in a pool copes with a player who has no team list, and with a player who has left', () => frozen(async () => {
  const bare = room(state({ order: ['p1', 'p2'], cp: 1 }));
  await bare.app.undoDraft();
  assert.deepEqual(bare.app.__calls.toasts, []);
  assert.equal(bare.srv.read().ds.cp, 0);

  const left = room(state({ order: ['p9', 'p2'], cp: 1 }));
  await left.app.undoDraft();
  assert.deepEqual(left.app.__calls.toasts, []);
  assert.equal(left.srv.read().ds.cp, 0);
  assert.deepEqual(left.srv.read().players[1].teamIds, ['t1'], 'nobody else loses a team');
}));

test('reset in the pool kept on the phone asks first (as a dangerous question) and leaves an unstarted draft with empty rosters', () => frozen(async () => {
  const app = draftApp(picked());
  const asked = [];
  let answer = false;
  app.appConfirm = async (m, o) => { asked.push(o); return answer; };
  await app.resetDraft();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].danger, true);
  assert.equal(app.S.ds.cp, 2, 'answered No: the draft stays');
  assert.equal(app.__calls.saveState, 0);
  answer = true;
  await app.resetDraft();
  assert.deepEqual([app.S.ds.order, app.S.ds.cp, app.S.ds.started, app.S.ds.complete], [[], 0, false, false]);
  assert.deepEqual(app.S.players.map(p => p.teamIds), [[], []]);
  assert.equal(app.clockStops, 1);
  assert.equal(app.__calls.saveState, 1);
}));
