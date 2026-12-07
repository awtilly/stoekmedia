const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The overnight catch-up ends at the last day with tournament games. When that day and the one before it were both
 * game days and nobody had the earlier one open (Thursday's finals unwatched, no Live tab on Friday morning), the
 * earlier day was never read: its slots stayed empty and every later final for them waited for good. While a final
 * waits on an empty feeder, the Live tab's tick now reads the days before (three weeks at most, once per session and waiting
 * set) and checks only the finals won by a team of a waiting game.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 12); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0;';
const TODAY = '20270321'; // Sunday of the second round
const SAT = '20270320', FRI = '20270319', THU = '20270318';

function setup(opts) {
  const o = Object.assign({ today: TODAY }, opts || {});
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const before = (d) => vm.runInThisContext('dayBefore("' + d + '")');
  // the ordinary catch-up is done for this session: these tests are about the walk that follows it
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("' + o.today + '"); _catchUpDone = "room1|' + before(o.today) + '";');
  const T = id => app.S.teams.find(t => t.id === id);
  // Thursday: South-1 beat South-16, nobody had it open -> South[0] is empty. South-8 beat South-9 is in (South[1]).
  const thu = finalGame(T('South-16'), T('South-1'), T('South-1')); thu.id = 'thu-1v16';
  // Friday: another first-round game nobody has seen either; no final waits on it
  const fri = finalGame(T('West-16'), T('West-1'), T('West-1')); fri.id = 'fri-west';
  // Saturday: South-1 beat South-8 in the second round (South[8]); it waits on South[0]
  const sat = finalGame(T('South-8'), T('South-1'), T('South-1')); sat.id = 'sat-1v8';
  app.S.bracket.South[1] = 'South-8';
  app.S.bracket.East[0] = 'East-1';
  const day = (events) => ({ events, fetchedAt: ts(Date.now() - 86400000) });
  const docs = { [o.today]: { events: [], fetchedAt: ts(Date.now() - 3600000) }, [SAT]: day([sat]), [FRI]: day([fri]), [THU]: day([thu]) };
  const t = { app, thu, fri, sat, docs, T, reads: [], resultReads: [], sets: [], relay: [], intervals: [], relayAnswer: () => ({ games: [] }) };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  app.scoreboardDay = () => o.today;
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') { t.reads.push(id); if (t.onRead) t.onRead(id); return { exists: !!docs[id], metadata: { fromCache: !!t.fromCache }, data: () => docs[id] }; }
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: app.S.bracket }) }) };
    },
    collection: () => ({ doc: (gid) => ({ get: async () => { t.resultReads.push(gid); return { exists: false }; }, set: async () => { t.sets.push(gid); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  app.autoResolvePlayIns = () => {};
  app.catchUpOpenSlots = async () => {}; // the walk for open slots has its own file (catchup-open-slots.test.js)
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard;
  app.ncaa.fetchScoreboard = async (d) => { t.relay.push(d); return t.relayAnswer(d); };
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.wait = (g) => { globalThis.__waitingGame = g; vm.runInThisContext('_pendingAdvance.set(globalThis.__waitingGame.id, globalThis.__waitingGame)'); };
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch;
    delete globalThis.__waitingGame;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}
const feederReads = (t) => t.reads.filter(d => d !== TODAY);

test('a second-round final waits on a first-round game nobody saw: the tick finds that game and both winners land', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(feederReads(t), [], 'opening the Live tab reads nothing more; the walk belongs to the 30 s tick');
    t.intervals[0]();
    await tick(30);
    assert.deepEqual(feederReads(t), [SAT, FRI, THU], 'the days before, newest first, up to the feeder');
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'the first-round winner');
    assert.equal(t.app.S.bracket.South[8], 'South-1', 'and the final that waited on it');
    assert.equal(t.app.eval('_pendingAdvance.size'), 0);
    assert.ok(t.app.__calls.saveState >= 1, 'saved');
    assert.deepEqual(t.sets, [], 'no gameResult days later (that document is what sends the push)');
  } finally { t.done(); }
});

test('only the finals won by a team of the waiting game are checked: the other unseen game of those days is left alone', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.equal(t.app.S.bracket.West[0], null, 'Friday\'s game is not this walk\'s business');
    assert.deepEqual(t.resultReads, ['thu-1v16'], 'one gameResult read: the feeder');
  } finally { t.done(); }
});

test('no final waits: the tick reads no day before', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick();
    assert.deepEqual(feederReads(t), []);
  } finally { t.done(); }
});

test('a final whose slot is already decided is a leftover, not a waiting final: no walk', async () => {
  const t = setup();
  try {
    t.app.S.bracket.South[0] = 'South-1';
    t.app.S.bracket.South[8] = 'South-1';
    t.wait(t.sat);
    t.wait(t.thu);
    assert.equal(t.app.finalWaitsOnFeeder(t.sat), false);
    assert.equal(t.app.finalWaitsOnFeeder(t.thu), false);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), []);
    assert.equal(t.app.__calls.saveState, 0);
  } finally { t.done(); }
});

test('a slot the commissioner decided the other way is not a waiting final either', async () => {
  const t = setup();
  try {
    t.app.S.bracket.South[0] = 'South-1';
    t.app.S.bracket.South[8] = 'South-8'; // set by hand against the feed
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), []);
    assert.equal(t.app.S.bracket.South[8], 'South-8');
  } finally { t.done(); }
});

test('a feeder the commissioner decided the other way stays as it is, and the waiting final stays waiting', async () => {
  const t = setup();
  try {
    t.app.S.bracket.South[0] = 'South-16'; // set by hand against the feed
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(t.app.S.bracket.South[0], 'South-16');
    assert.equal(t.app.S.bracket.South[8], null);
    assert.deepEqual(t.resultReads, [], 'the decided game is not even checked');
    assert.equal(t.app.__calls.saveState, 0);
    assert.equal(feederReads(t).length, 20, 'one walk');
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(feederReads(t).length, 20, 'and not again this session');
  } finally { t.done(); }
});

test('the earlier game is in the list of today (its slot was emptied again): the poll owns it, no day before is read', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.app.startLiveRefresh();
    globalThis.__today = [t.thu]; vm.runInThisContext('liveScores = globalThis.__today');
    assert.equal(t.app.feederIsToday(t.sat), true);
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), []);
  } finally { delete globalThis.__today; t.done(); }
});

test('the list of today has other finals only, or the earlier game already placed: the walk runs', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.app.startLiveRefresh();
    const placed = finalGame(t.T('South-9'), t.T('South-8'), t.T('South-8')); placed.id = 'today-8v9'; // South[1] is in
    globalThis.__today = [t.fri, placed, t.sat]; vm.runInThisContext('liveScores = globalThis.__today');
    assert.equal(t.app.feederIsToday(t.sat), false);
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(t.app.S.bracket.South[0], 'South-1');
    assert.equal(t.app.S.bracket.South[8], 'South-1');
  } finally { delete globalThis.__today; t.done(); }
});

test('the feeder is nowhere in the days before: every March day is read once, then done for the session', async () => {
  const t = setup();
  try {
    delete t.docs[THU];
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(feederReads(t).length, 20);
    assert.equal(feederReads(t)[19], '20270301', 'back to the first of March, not into February');
    assert.equal(t.app.S.bracket.South[8], null);
    await t.app.catchUpWaitingFeeders();
    t.intervals[0]();
    await tick(30);
    assert.equal(feederReads(t).length, 20, 'the same waiting final does not start a second walk');
  } finally { t.done(); }
});

test('a day that cannot be read ends the walk; it is tried again after two minutes, not on the next tick', async () => {
  const t = setup();
  try {
    delete t.docs[FRI];
    t.relayAnswer = () => null;
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), [SAT, FRI]);
    assert.equal(t.app.S.bracket.South[0], null);
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), [SAT, FRI], 'not again inside two minutes');
    t.relayAnswer = () => ({ games: [] });
    vm.runInThisContext('_feederWalkAt = Date.now() - 3 * 60 * 1000;');
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(t.app.S.bracket.South[0], 'South-1');
    assert.equal(t.app.S.bracket.South[8], 'South-1');
  } finally { t.done(); }
});

test('days read from the on-device copy: what is there is used, and the walk is made again later', async () => {
  const t = setup();
  try {
    t.fromCache = true;
    t.docs[THU] = { events: [], fetchedAt: ts(Date.now() - 86400000) }; // the copy predates the final
    t.relayAnswer = () => null;
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(t.app.S.bracket.South[0], null);
    assert.ok(t.app.eval('_feederWalkAt') > 0, 'not marked done');
    assert.equal(t.app.eval('_feederWalkDone'), null);
  } finally { t.done(); }
});

test('the room is left during the walk: no more days are read and nothing is filled', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.onRead = (id) => { if (id === FRI) t.app.roomId = 'room2'; };
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), [SAT, FRI]);
    assert.equal(t.app.S.bracket.South[0], null);
    assert.equal(t.app.__calls.saveState, 0);
  } finally { t.done(); }
});

test('not on the Live tab, a day picked, or the room document not in yet: no walk', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    await t.app.catchUpWaitingFeeders(); // no Live refresh running
    t.app.startLiveRefresh();
    t.app.S.liveScoresDate = SAT;
    await t.app.catchUpWaitingFeeders();
    t.app.S.liveScoresDate = null;
    vm.runInThisContext('_lastSyncedState = null;');
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), []);
  } finally { t.done(); }
});

test('outside March and April nothing is walked', async () => {
  const t = setup({ today: '20270602' });
  try {
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(t.reads.filter(d => d !== '20270602'), []);
  } finally { t.done(); }
});

test('the title game waits on a semifinal nobody saw: the champion lands', async () => {
  const t = setup({ today: '20270406' });
  try {
    const R = ['South', 'East', 'Midwest', 'West'];
    for (const r of R) t.app.S.bracket[r][14] = r + '-1';
    const pairs = typeof t.app.ffPairs === 'function' ? t.app.ffPairs() : [[R[0], R[1]], [R[2], R[3]]];
    const a = t.T(pairs[0][0] + '-1'), a2 = t.T(pairs[0][1] + '-1'), b = t.T(pairs[1][0] + '-1'), b2 = t.T(pairs[1][1] + '-1');
    t.app.S.bracket.ff[1] = b.id;                       // the second semifinal is in, the first was never seen
    const semi = finalGame(a2, a, a); semi.id = 'semi-1';
    const semi2 = finalGame(b2, b, b); semi2.id = 'semi-2';
    const title = finalGame(a, b, b); title.id = 'title'; // won by the team whose semifinal IS in
    t.docs['20270405'] = { events: [title], fetchedAt: ts(Date.now() - 3600000) };
    t.docs['20270404'] = { events: [], fetchedAt: ts(Date.now() - 3600000) };
    t.docs['20270403'] = { events: [semi2, semi], fetchedAt: ts(Date.now() - 3600000) };
    t.wait(title);
    assert.equal(t.app.finalWaitsOnFeeder(title), true, 'a title game with one semifinal missing waits');
    assert.equal(t.app.finalWaitsOnFeeder(semi2), true, 'the decided semifinal cannot be told from it yet (the walk checks it and finds it placed)');
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick(30);
    assert.equal(t.app.S.bracket.ff[0], a.id, 'the missing semifinal');
    assert.equal(t.app.S.bracket.ff[2], b.id, 'and the champion');
    assert.equal(t.app.finalWaitsOnFeeder(semi2), false, 'with both semifinals in, a decided semifinal is a leftover');
  } finally { t.done(); }
});
