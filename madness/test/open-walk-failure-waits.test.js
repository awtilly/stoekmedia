const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The overnight catch-up reads yesterday, and the feeder walk reads further back only for a final that WAITS on a
 * missed game. A missed game whose next game has not been played yet had nobody asking for it: Friday's first-round
 * winners, with the app opened on Sunday morning only, stayed out of the bracket (and the standings) until Sunday's
 * games ended in front of somebody. Once per room, day and session the Live tab's tick now reads the days before for
 * every empty slot whose two teams are known.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 40); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0; _openWalkDone = null; _openWalkBusy = false; _openWalkAt = 0;';
const SUN = '20270321', SAT = '20270320', FRI = '20270319', THU = '20270318', WED = '20270317', TUE = '20270316';

/* Thursday's first round: South and East (16 games); Friday's: Midwest and West. */
const R1 = [[1, 16], [8, 9], [5, 12], [4, 13], [6, 11], [3, 14], [7, 10], [2, 15]];
function setup(opts) {
  const o = Object.assign({ today: SUN, thursdayIn: true }, opts || {});
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const before = (d) => vm.runInThisContext('dayBefore("' + d + '")');
  // the ordinary catch-up is done for this session: these tests are about the walk that follows it
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("' + o.today + '"); _catchUpDone = "room1|' + before(o.today) + '";');
  const T = id => app.S.teams.find(t => t.id === id);
  const first = (region) => R1.map(([hi, lo]) => { const g = finalGame(T(region + '-' + lo), T(region + '-' + hi), T(region + '-' + hi)); g.id = 'r1-' + region + '-' + hi; return g; });
  const thu = first('South').concat(first('East')), fri = first('Midwest').concat(first('West'));
  if (o.thursdayIn) for (const r of ['South', 'East']) R1.forEach(([hi], gi) => { app.S.bracket[r][gi] = r + '-' + hi; });
  const nit = finalGame(T('South-16'), T('East-16'), T('East-16')); nit.id = 'nit-1'; nit.tournament = false;
  const day = (events) => ({ events, fetchedAt: ts(Date.now() - 86400000) });
  const docs = { [o.today]: { events: [], fetchedAt: ts(Date.now() - 3600000) }, [FRI]: day(fri), [THU]: day(thu) };
  const t = { app, thu, fri, nit, docs, day, T, reads: [], resultReads: [], sets: [], relay: [], intervals: [], relayAnswer: () => [t.nit] };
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
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard; t.realParse = app.ncaa.parseScoreboard;
  // a day without a document: the relay answers with a list holding no tournament game (null = it cannot say)
  app.ncaa.fetchScoreboard = async (d) => { t.relay.push(d); return t.relayAnswer(d); };
  app.ncaa.parseScoreboard = (x) => x;
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}
const past = (t, today) => t.reads.filter(d => d !== (today || SUN));
const winners = (app) => Object.values(app.S.bracket).reduce((n, a) => n + a.filter(Boolean).length, 0);


/* The walk for open slots can also fail outright: the read of a day throws (the relay call is rejected instead of
 * answering "it cannot say"). The walk then ends, is free to run again, and is tried again after two minutes, not
 * on every 30 s tick. No test reached those lines before (found by listing the lines the suite never runs). */
test('an open-slot walk that fails outright is not repeated on the next tick, and a later one fills the slots', async () => {
  const t = setup();
  const realWarn = console.warn;
  const warned = [];
  console.warn = (...a) => { warned.push(String(a[0])); };
  try {
    t.relayAnswer = () => { throw new Error('relay call rejected'); }; // Saturday has no document and the relay call fails
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(60);
    assert.deepEqual(t.relay, [SAT]);
    assert.equal(warned.filter(w => w.includes('Open-slot catch-up failed')).length, 1);
    assert.equal(t.app.eval('_openWalkBusy'), false, 'free to run again');
    assert.equal(t.app.eval('_openWalkDone'), null, 'not done for the session');
    assert.equal(winners(t.app), 16);
    t.intervals[0](); await tick(60);
    assert.deepEqual(t.relay, [SAT], 'not asked again on the next tick');
    vm.runInThisContext('_openWalkAt = Date.now() - 3 * 60 * 1000');
    t.relayAnswer = () => [t.nit];
    t.intervals[0](); await tick(200);
    assert.equal(winners(t.app), 32);
  } finally { console.warn = realWarn; t.done(); }
});
