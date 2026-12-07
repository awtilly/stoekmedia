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

test('one morning: the catch-up and the open-slot walk read Friday once between them', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();          // the catch-up reads Friday and fills its sixteen winners
    await tick();
    assert.equal(winners(t.app), 32);
    assert.equal(t.count(FRI), 1);
    t.intervals[0]();                  // the 30 s tick: nothing is open any more
    await tick();
    t.app.S.bracket.Midwest[0] = null; // a slot open again: the open-slot walk wants Friday
    vm.runInThisContext('_openWalkDone = null; _advancedFinals.clear(); _reportedFinals.clear(); _pendingAdvance.clear();');
    t.intervals[0]();
    await tick();
    assert.equal(t.app.S.bracket.Midwest[0], 'Midwest-1', 'filled from the kept list');
    assert.equal(t.count(FRI), 1, 'Friday is not read a second time');
  } finally { t.done(); }
});

test('a second pool in the same session walks the kept days: no read, and its own bracket is filled', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.count(FRI), 1);
    t.app.stopLiveRefresh();
    t.app.roomId = 'room2';
    for (const r of ['Midwest', 'West']) for (let gi = 0; gi < 8; gi++) t.app.S.bracket[r][gi] = null;
    vm.runInThisContext('_reportedFinals.clear(); _advancedFinals.clear(); _pendingAdvance.clear(); _unsyncedAdvances.clear();');
    t.app.startLiveRefresh();
    await tick();
    assert.equal(winners(t.app), 32);
    assert.equal(t.count(FRI), 1);
  } finally { t.done(); }
});

test('a day read from the on-device copy is not kept: it is read again', async () => {
  const t = setup();
  try {
    t.fromCache = true;
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.kept(), '');
    t.fromCache = false;
    t.intervals[0]();
    await tick();
    assert.equal(t.count(FRI), 2, 'the tick reads Friday again from the server');
    assert.equal(t.kept().includes(FRI), true);
  } finally { t.done(); }
});

test('a day with a tournament game still being played is not kept', async () => {
  const t = setup();
  try {
    t.fri[0].state = 'in'; t.fri[0].completed = false;
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.kept().includes(FRI), false);
    assert.equal(t.app.S.bracket.Midwest[0], null);
    assert.equal(t.app.S.bracket.Midwest[1], 'Midwest-8', 'the finished games of that day are used all the same');
  } finally { t.done(); }
});

test('today is never kept, an empty day is never kept, an unreadable day is never kept', async () => {
  const t = setup();
  try {
    vm.runInThisContext('keepPastDay("' + SAT + '", [{ tournament: true, state: "post", completed: true }], false)');
    assert.equal(t.kept(), '', 'today');
    vm.runInThisContext('keepPastDay("' + FRI + '", [], false); keepPastDay("' + FRI + '", null, false);');
    assert.equal(t.kept(), '', 'empty / unreadable');
    t.unreadable = true;
    t.relayAnswer = () => null;        // no document, and the relay cannot say
    const r = await vm.runInThisContext('readPastDay("' + FRI + '")');
    assert.equal(r.games, null);
    assert.equal(t.kept(), '');
    t.relayAnswer = () => t.fri;       // the relay answers: that list is kept
    const r2 = await vm.runInThisContext('readPastDay("' + FRI + '")');
    assert.equal(r2.games.length, 16);
    assert.equal(r2.fromCache, false);
    assert.equal(t.kept(), FRI);
    const n = t.reads.length, m = t.relay.length;
    const r3 = await vm.runInThisContext('readPastDay("' + FRI + '")');
    assert.equal(r3.games, r2.games);
    assert.equal(t.reads.length, n, 'no document read');
    assert.equal(t.relay.length, m, 'no relay request');
  } finally { t.done(); }
});

test('the kept list has an upper bound: the oldest day read goes first', async () => {
  const t = setup({ today: '20270430' });
  try {
    const g = [{ tournament: true, state: 'post', completed: true }];
    for (let d = 1; d <= 26; d++) vm.runInThisContext('keepPastDay')('202704' + String(d).padStart(2, '0'), g, false);
    const kept = t.kept().split(',');
    assert.equal(kept.length, 24);
    assert.equal(kept[0], '20270403');
    assert.equal(kept[23], '20270426');
  } finally { t.done(); }
});

test('the app left open over the day change: yesterday is read then, and only once', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.count(FRI), 1);
    // Sunday: Saturday's second-round games were not watched
    const sat = [finalGame(t.T('South-8'), t.T('South-1'), t.T('South-1'))]; sat[0].id = 'r2-South-1';
    t.docs[SAT] = t.day(sat);
    t.docs[SUN] = { events: [], fetchedAt: ts(Date.now()) };
    t.today = SUN;
    vm.runInThisContext('_emptyDaysConfirmed.delete("' + SAT + '"); _emptyDaysConfirmed.add("' + SUN + '");');
    t.intervals[0]();
    await tick();
    assert.equal(t.app.S.bracket.South[8], 'South-1');
    assert.equal(t.count(SAT), 1);
    t.intervals[0]();
    await tick();
    assert.equal(t.count(SAT), 1);
    assert.equal(t.count(FRI), 1, 'Friday is still the list kept on Saturday');
  } finally { t.done(); }
});
