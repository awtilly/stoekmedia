// startDraft() and the draft state it writes (js/80-pages.js): the first pick, the first clock and the
// "2+ players, a team each" limits could be changed without any test noticing.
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
    assert.equal(vm.runInThisContext('_pickInFlight'), false, 'a freshly loaded page has no pick under way (true would refuse every pick)');
  }
  app.firebase = { firestore: { Timestamp: { fromDate: d => ({ ms: d.getTime() }) }, FieldValue: { serverTimestamp: () => 'server-time' } } };
  vm.runInThisContext('_serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
const people = n => ['p1', 'p2', 'p3'].slice(0, n).map(id => ({ id, name: id.toUpperCase(), teamIds: ['old-' + id] }));
const teams = n => ['t1', 't2', 't3'].slice(0, n).map((id, i) => ({ id, name: id.toUpperCase(), seed: i + 1, region: 'East' }));

// a pool whose room document holds exactly what this phone shows
function room(nPlayers, nTeams, duration) {
  const app = draftApp({ players: people(nPlayers), teams: teams(nTeams), ds: { order: [], cp: 0, started: false, complete: false } });
  if (duration !== undefined) app.S.draftClockDuration = duration;
  const srv = { state: JSON.stringify({ players: people(nPlayers), teams: teams(nTeams), ds: { order: [], cp: 0, started: false, complete: false } }), updates: [] };
  const ref = { id: 'room1' };
  app.roomId = 'room1';
  app.db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: async fn => {
      await fn({ get: async () => ({ exists: true, data: () => ({ state: srv.state }) }), update: (r, data) => { srv.updates.push(data); srv.state = data.state; } });
    }
  };
  srv.read = () => JSON.parse(srv.state);
  return { app, srv };
}
async function frozen(fn) {
  const realNow = Date.now, warn = console.warn;
  Date.now = () => T0;
  console.warn = () => {};
  try { await fn(); } finally { Date.now = realNow; console.warn = warn; }
}

test('in a pool: two players and two teams are enough; the draft starts at the first pick with a full clock', () => frozen(async () => {
  const { app, srv } = room(2, 2, 90);
  await app.startDraft();
  assert.deepEqual(app.__calls.toasts, []);
  assert.equal(srv.updates.length, 1);
  assert.equal(srv.updates[0].updatedAt, 'server-time');
  const s = srv.read();
  assert.deepEqual(s.ds.order, ['p1', 'p2']);
  assert.equal(s.ds.cp, 0);
  assert.equal(s.ds.started, true);
  assert.equal(s.ds.complete, false);
  assert.equal(s.ds.timerDuration, 90);
  assert.deepEqual(s.ds.pickDeadline, { ms: T0 + 90000 });
  assert.equal(s.ds.timerPaused, false);
  assert.equal(s.ds.pausedRemaining, null);
  assert.deepEqual(s.players.map(p => p.teamIds), [[], []], 'everybody starts with no teams');
}));

test('in a pool: a one-second clock is a clock; no clock chosen means no deadline', () => frozen(async () => {
  const one = room(2, 2, 1);
  await one.app.startDraft();
  assert.equal(one.srv.read().ds.timerDuration, 1);
  assert.deepEqual(one.srv.read().ds.pickDeadline, { ms: T0 + 1000 });

  const none = room(2, 2);
  await none.app.startDraft();
  assert.equal(none.srv.read().ds.started, true);
  assert.equal(none.srv.read().ds.timerDuration, 0);
  assert.equal(none.srv.read().ds.pickDeadline, null);
}));

test('in a pool: one player, or fewer teams than players, does not start', () => frozen(async () => {
  for (const [p, t] of [[1, 3], [3, 2]]) {
    const { app, srv } = room(p, t, 60);
    await app.startDraft();
    assert.equal(srv.updates.length, 0, p + ' players, ' + t + ' teams');
    assert.deepEqual(app.__calls.toasts, ['Need 2+ players and at least one team per player']);
  }
}));

test('in the pool kept on the phone: the same first state, and the clock runs only when one was chosen', () => frozen(async () => {
  const mk = duration => {
    const app = draftApp({ players: people(2), teams: teams(3), ds: { order: [], cp: 0, started: false, complete: false } });
    if (duration !== undefined) app.S.draftClockDuration = duration;
    app.clockStarts = 0;
    app.startDraftClock = () => { app.clockStarts++; };
    return app;
  };
  const a = mk(1);
  await a.startDraft();
  assert.equal(a.clockStarts, 1, 'a one-second clock is started');
  assert.equal(a.S.ds.cp, 0);
  assert.equal(a.S.ds.started, true);
  assert.equal(a.S.ds.complete, false);
  assert.deepEqual(a.S.ds.pickDeadline, { ms: T0 + 1000 });
  assert.equal(a.S.ds.timerPaused, false);
  assert.deepEqual(a.S.players.map(p => p.teamIds), [[], []]);
  assert.equal(a.__calls.saveState, 1);

  const b = mk();
  await b.startDraft();
  assert.equal(b.clockStarts, 0);
  assert.equal(b.S.ds.timerDuration, 0);
  assert.equal(b.S.ds.pickDeadline, null);
  assert.equal(b.S.ds.started, true);
}));
