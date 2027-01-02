const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The overnight catch-up read ONE day back. The tournament has off days: Monday to Wednesday after each weekend,
 * Monday to Friday before the Final Four, the Sunday before the title game. A final nobody had open on the last game
 * day (the late Sunday game) was only caught if somebody opened the Live tab on the very next day; by Thursday the
 * day before is an empty Wednesday and the slot stayed empty, with the next round's result unable to land on it.
 * A day before with no tournament game is now stepped over, six days back at most, once the bracket has a winner.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 12); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null;';
const TODAY = '20270325'; // Sweet 16 Thursday; 24, 23, 22 are off days, 21 is the Sunday of the second round
const OFF = ['20270324', '20270323', '20270322'];
const SUNDAY = '20270321';

function setup(opts) {
  const o = Object.assign({ winnerInBracket: true }, opts || {});
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("' + TODAY + '");');
  const T = id => app.S.teams.find(t => t.id === id);
  const late = finalGame(T('South-16'), T('South-1'), T('South-1'));
  late.id = 'late-sunday-game';
  if (o.winnerInBracket) app.S.bracket.East[0] = 'East-1'; // the tournament is under way
  const empty = () => ({ events: [], fetchedAt: ts(Date.now() - 3600000) });
  const docs = { [TODAY]: empty(), [SUNDAY]: { events: [late], fetchedAt: ts(Date.now() - 86400000) } };
  for (const d of OFF) docs[d] = empty();
  const t = { app, late, docs, T, reads: [], sets: [], relay: [], intervals: [], relayAnswer: () => ({ games: [] }) };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  app.scoreboardDay = () => TODAY;
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') { t.reads.push(id); if (t.onRead) t.onRead(id); return { exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }; }
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: app.S.bracket }) }) };
    },
    collection: () => ({ doc: (gid) => ({ get: async () => ({ exists: false }), set: async () => { t.sets.push(gid); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  app.autoResolvePlayIns = () => {};
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard;
  app.ncaa.fetchScoreboard = async (day) => { t.relay.push(day); return t.relayAnswer(day); };
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}

test('Thursday after three off days: the late Sunday final nobody had open is filled, with no late push', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(t.reads, [...OFF, SUNDAY], 'the off days are stepped over, back to the last game day');
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'the winner is in the bracket');
    assert.equal(t.app.__calls.saveState, 1, 'and saved');
    assert.deepEqual(t.sets, [], 'no gameResult days later (that document is what sends the push)');
    assert.deepEqual(t.relay, OFF, 'each empty off day is confirmed once through the relay');
  } finally { t.done(); }
});

test('the off days have no document at all (nothing polled them): the relay says "no games" and the walk goes on', async () => {
  const t = setup();
  try {
    for (const d of OFF) delete t.docs[d];
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1');
    assert.deepEqual(t.relay, OFF);
  } finally { t.done(); }
});

test('a day of other games only (NIT) is stepped over without asking the relay', async () => {
  const t = setup();
  try {
    const nit = finalGame(t.T('West-16'), t.T('West-1'), t.T('West-1'));
    nit.id = 'nit-game'; nit.tournament = false;
    t.docs[OFF[1]] = { events: [nit], fetchedAt: ts(Date.now() - 3600000) };
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1');
    assert.equal(t.app.S.bracket.West[0], null, 'the NIT game fills nothing');
    assert.deepEqual(t.relay, [OFF[0], OFF[2]]);
  } finally { t.done(); }
});

test('before the first winner there is nothing further back: one day, as before', async () => {
  const t = setup({ winnerInBracket: false });
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(t.reads, [OFF[0]]);
    assert.equal(t.app.S.bracket.South[0], null);
    t.intervals[0]();
    await tick();
    assert.deepEqual(t.reads, [OFF[0]], 'done for the session');
  } finally { t.done(); }
});

test('a day before with tournament games is walked and the walk stops there', async () => {
  const t = setup();
  try {
    const wed = finalGame(t.T('West-16'), t.T('West-1'), t.T('West-1'));
    wed.id = 'wednesday-game';
    t.docs[OFF[0]] = { events: [wed], fetchedAt: ts(Date.now() - 3600000) };
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(t.reads, [OFF[0]]);
    assert.equal(t.app.S.bracket.West[0], 'West-1');
    assert.deepEqual(t.relay, []);
  } finally { t.done(); }
});

test('six days back at most, then done for the session', async () => {
  const t = setup();
  try {
    delete t.docs[SUNDAY];
    t.app.startLiveRefresh();
    await tick(20);
    assert.deepEqual(t.reads, ['20270324', '20270323', '20270322', '20270321', '20270320', '20270319']);
    assert.equal(t.app.__calls.saveState, 0);
    t.intervals[0]();
    await tick(20);
    assert.equal(t.reads.length, 6, 'not walked again on the next tick');
  } finally { t.done(); }
});

test('the relay cannot say on one off day: the walk waits there, asks nothing twice, and finishes when the relay answers', async () => {
  const t = setup();
  try {
    t.relayAnswer = (day) => (day === OFF[1] ? null : { games: [] });
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(t.relay, [OFF[0], OFF[1]]);
    assert.equal(t.app.S.bracket.South[0], null, 'nothing filled from a day that was not reached');
    t.intervals[0]();
    await tick();
    assert.deepEqual(t.relay, [OFF[0], OFF[1]], 'inside two minutes the relay is not asked again, and never for the confirmed day');
    t.relayAnswer = () => ({ games: [] });
    vm.runInThisContext('_catchUpRelayAt = Date.now() - 3 * 60 * 1000;');
    t.intervals[0]();
    await tick();
    assert.deepEqual(t.relay, [OFF[0], OFF[1], OFF[1], OFF[2]]);
    assert.equal(t.app.S.bracket.South[0], 'South-1');
  } finally { t.done(); }
});

test('the room is left during the walk: no more days are read and nothing is filled; the next visit starts over', async () => {
  const t = setup();
  try {
    t.onRead = (id) => { if (id === OFF[1]) t.app.roomId = 'room2'; };
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(t.reads, [OFF[0], OFF[1]], 'the walk ends at the read that was out when the room changed');
    assert.equal(t.app.S.bracket.South[0], null);
    assert.equal(t.app.__calls.saveState, 0);
    t.onRead = null;
    t.app.roomId = 'room1';
    t.intervals[0]();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'back in the room, the tick walks it');
  } finally { t.done(); }
});

test('outside March and April only the day before is read: an unfinished pool is not walked back all year', async () => {
  const t = setup();
  try {
    t.app.scoreboardDay = () => '20271110';
    t.app.startLiveRefresh();
    await tick(20);
    assert.deepEqual(t.reads, ['20271109']);
    assert.deepEqual(t.relay.filter(d => d !== '20271110'), ['20271109'], 'no document in November: the relay is asked for that one day before (the day on screen has its own check)');
    t.intervals[0]();
    await tick(20);
    assert.deepEqual(t.reads, ['20271109'], 'done for the session');
  } finally { t.done(); }
});
