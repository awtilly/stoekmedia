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

/* The walk back through earlier days can also fail outright: the read of a day throws (the relay call is rejected
 * instead of answering "nothing"). The walk then ends, is free to run again, and is tried again after two minutes,
 * not on every 30 s tick. No test reached those lines before (found by listing the lines the suite never runs). */
test('a walk that fails outright is not repeated inside two minutes, and the next one still fills the bracket', async () => {
  const t = setup();
  const realWarn = console.warn;
  const warned = [];
  console.warn = (...a) => { warned.push(String(a[0])); };
  try {
    delete t.docs[FRI];
    t.relayAnswer = () => { throw new Error('relay call rejected'); };
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await t.app.catchUpWaitingFeeders();
    await tick();
    assert.deepEqual(feederReads(t), [SAT, FRI], 'the walk ended at the day that threw');
    assert.equal(warned.filter(w => w.includes('Feeder catch-up failed')).length, 1);
    assert.equal(t.app.eval('_feederWalkBusy'), false, 'free to run again');
    assert.equal(t.app.eval('_feederWalkDone'), null, 'not done for the session');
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
  } finally { console.warn = realWarn; t.done(); }
});
