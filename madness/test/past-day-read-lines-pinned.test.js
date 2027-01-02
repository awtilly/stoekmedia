const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The overnight catch-up, the feeder walk and the open-slot walk each read the days before for themselves, so one
 * morning asked for the same day two or three times. A finished day read from the server or the relay is now kept
 * for the session and shared by the three. These tests pin what is kept and what is not.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 40); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0; _openWalkDone = null; _openWalkBusy = false; _openWalkAt = 0;';
const SUN = '20270321', SAT = '20270320', FRI = '20270319', THU = '20270318', WED = '20270317';
const R1 = [[1, 16], [8, 9], [5, 12], [4, 13], [6, 11], [3, 14], [7, 10], [2, 15]];

/* Saturday morning. Thursday (South, East) was watched; Friday (Midwest, West) was not. */
function setup(opts) {
  const o = Object.assign({ today: SAT }, opts || {});
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("' + o.today + '");');
  const T = id => app.S.teams.find(t => t.id === id);
  const first = (region) => R1.map(([hi, lo]) => { const g = finalGame(T(region + '-' + lo), T(region + '-' + hi), T(region + '-' + hi)); g.id = 'r1-' + region + '-' + hi; return g; });
  const thu = first('South').concat(first('East')), fri = first('Midwest').concat(first('West'));
  for (const r of ['South', 'East']) R1.forEach(([hi], gi) => { app.S.bracket[r][gi] = r + '-' + hi; });
  const nit = finalGame(T('South-16'), T('East-16'), T('East-16')); nit.id = 'nit-1'; nit.tournament = false;
  const day = (events) => ({ events, fetchedAt: ts(Date.now() - 86400000) });
  const docs = { [o.today]: { events: [], fetchedAt: ts(Date.now() - 3600000) }, [FRI]: day(fri), [THU]: day(thu) };
  const t = { app, thu, fri, nit, docs, day, T, reads: [], sets: [], relay: [], intervals: [], relayAnswer: () => [t.nit] };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  t.today = o.today;
  app.scoreboardDay = () => t.today;
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') { t.reads.push(id); if (t.unreadable) throw new Error('offline'); return { exists: !!docs[id], metadata: { fromCache: !!t.fromCache }, data: () => docs[id] }; }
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
  t.realFetch = app.ncaa.fetchScoreboard; t.realParse = app.ncaa.parseScoreboard;
  app.ncaa.fetchScoreboard = async (d) => { t.relay.push(d); return t.relayAnswer(d); };
  app.ncaa.parseScoreboard = (x) => x;
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.count = (d) => t.reads.filter(x => x === d).length;
  t.kept = () => vm.runInThisContext('Array.from(_pastDays.keys()).sort().join(",")');
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}
const winners = (app) => Object.values(app.S.bracket).reduce((n, a) => n + a.filter(Boolean).length, 0);

/* readPastDay and keepPastDay, line by line (past-day-cache.test.js covers the walks that use them). */
// Read before any test resets them: what the app itself starts with (each test file is its own process).
const START_VALUES = (() => { createApp({ phase: 'live' }); return vm.runInThisContext('[_catchUpBusy, _feederWalkBusy, _openWalkBusy, _catchUpRelayAt]'); })();

test('the three look-backs start out idle: none is marked as already running when the app loads', () => {
  assert.deepEqual(START_VALUES, [false, false, false, 0]);
});

const confirmedOff = d => vm.runInThisContext('_emptyDaysConfirmed.has("' + d + '")');

test('a past day the relay answers with NO games is remembered as an off day; one it answers with games is not', async () => {
  const t = setup();
  try {
    t.unreadable = true;               // no readable document: the relay is asked
    t.relayAnswer = () => [];
    const off = await vm.runInThisContext('readPastDay("' + WED + '")');
    assert.deepEqual(off.games, []);
    assert.equal(confirmedOff(WED), true, 'an off day: the walks step over it from now on');
    assert.equal(t.kept(), '', 'an empty day is not kept as a list');
    t.relayAnswer = () => [t.nit];     // one game, not a tournament game
    const one = await vm.runInThisContext('readPastDay("' + THU + '")');
    assert.equal(one.games.length, 1);
    assert.equal(confirmedOff(THU), false, 'a day with a game is not an off day');
    t.relayAnswer = () => t.fri;       // a full tournament day
    const full = await vm.runInThisContext('readPastDay("' + FRI + '")');
    assert.equal(full.games.length, 16);
    assert.equal(confirmedOff(FRI), false, 'nor is a tournament day: the walks must go on reading it');
    assert.equal(t.kept(), [THU, FRI].sort().join(','));
  } finally { t.done(); }
});

test('a day is kept only when every tournament game on it is final AND marked completed', async () => {
  const t = setup();
  try {
    vm.runInThisContext('keepPastDay("' + FRI + '", [{ tournament: true, state: "post", completed: false }], false)');
    assert.equal(t.kept(), '', 'final by its state, not yet completed');
    vm.runInThisContext('keepPastDay("' + FRI + '", [{ tournament: true, state: "in", completed: true }], false)');
    assert.equal(t.kept(), '', 'marked completed, still in play by its state');
    vm.runInThisContext('keepPastDay("' + FRI + '", [{ tournament: true, state: "post", completed: true }, { tournament: false, state: "in", completed: false }], false)');
    assert.equal(t.kept(), FRI, 'a game outside the tournament does not count');
  } finally { t.done(); }
});

test('the overnight catch-up reads the day before through the relay: a day with games is not remembered as an off day', async () => {
  const t = setup();
  try {
    delete t.docs[FRI];                // no document for the day before
    t.relayAnswer = d => (d === FRI ? t.fri : []);
    await vm.runInThisContext('catchUpYesterdaysFinals()');
    await tick();
    assert.equal(t.relay.includes(FRI), true, 'the relay was asked for the day before');
    assert.equal(confirmedOff(FRI), false, 'a game day: the walks must go on reading it');
  } finally { t.done(); }
});

test('the overnight catch-up never looks further back than six days, also when all six were off days', async () => {
  const t = setup();
  try {
    delete t.docs[FRI]; delete t.docs[THU];   // no documents: every day before is asked of the relay, which has no games
    t.relayAnswer = () => [];
    for (const d of [THU, WED, '20270316', '20270315', '20270314']) vm.runInThisContext('_emptyDaysConfirmed.add("' + d + '")');
    t.app.startLiveRefresh();                 // Saturday morning: the walk starts at Friday
    await tick();
    assert.equal(t.relay.includes(FRI), true, 'the day before is asked about');
    assert.equal(t.relay.includes('20270314'), true, 'the sixth day back is still read, off day or not');
    assert.equal(t.relay.includes('20270313'), false, 'the seventh is not');
    assert.equal(t.count('20270313'), 0);
  } finally { t.done(); }
});
