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

test('Sunday morning, Friday unwatched: the tick reads back to Thursday and all sixteen winners land', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.deepEqual(past(t), [], 'opening the Live tab reads nothing more; the walk belongs to the 30 s tick');
    t.intervals[0]();
    await tick(200);
    assert.deepEqual(past(t), [SAT, FRI, THU], 'newest first: Friday holds the missed games, Thursday the last wins of the teams whose second-round games are still to come; each day once');
    assert.equal(winners(t.app), 32);
    assert.equal(t.app.S.bracket.West[0], 'West-1');
    assert.equal(t.app.S.bracket.Midwest[7], 'Midwest-2');
    assert.ok(t.app.__calls.saveState >= 1, 'saved');
    assert.deepEqual(t.sets, [], 'no gameResult days later (that document is what sends the push)');
  } finally { t.done(); }
});

test('once per room, day and session: the next ticks read nothing', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(200);
    const n = t.reads.length, r = t.relay.length;
    t.app.S.bracket.West[0] = null; // emptied by hand later in the session: not this walk's business any more
    t.intervals[0](); await tick(60);
    t.intervals[0](); await tick(60);
    assert.equal(past(t).length, past({ reads: t.reads.slice(0, n) }).length);
    assert.equal(t.relay.length, r);
    assert.equal(t.app.S.bracket.West[0], null);
  } finally { t.done(); }
});

test('nothing missed on a Saturday morning: two reads, nothing filled, nothing saved', async () => {
  const t = setup({ today: SAT });
  try {
    for (const r of ['Midwest', 'West']) R1.forEach(([hi], gi) => { t.app.S.bracket[r][gi] = r + '-' + hi; });
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(120);
    assert.deepEqual(past(t, SAT), [FRI, THU], 'each second-round slot is given up on the day its teams won their first game');
    assert.equal(winners(t.app), 32);
    assert.equal(t.app.__calls.saveState || 0, 0);
    assert.deepEqual(t.resultReads, []);
  } finally { t.done(); }
});

test('Friday morning of the first round, nothing missed: Thursday, then the day before it ends the walk', async () => {
  const t = setup({ today: FRI });
  try {
    delete t.docs[FRI]; t.docs[FRI] = { events: [], fetchedAt: ts(Date.now()) };
    const playin = finalGame(t.T('West-16'), t.T('East-15'), t.T('West-16')); playin.id = 'ff-1'; // a First Four game: not a first-round pairing
    t.docs[WED] = t.day([playin]);
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(120);
    assert.deepEqual(past(t, FRI), [THU, WED], 'first-round slots are given up on the first day without a first-round game');
    assert.equal(winners(t.app), 16);
  } finally { t.done(); }
});

test('before the first winner, with no open slot, or with a champion: no walk', async () => {
  const t = setup({ thursdayIn: false });
  try {
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(60);
    assert.deepEqual(past(t), [], 'no winner yet: nothing can have been missed');
    t.app.S.bracket.ff[2] = 'South-1'; t.app.S.bracket.South[0] = 'South-1';
    t.intervals[0](); await tick(60);
    assert.deepEqual(past(t), [], 'champion crowned');
  } finally { t.done(); }
});

test('a second-round game missed too: the walk is repeated over the days it holds and fills the next round as well', async () => {
  const t = setup({ today: '20270322' }); // Monday: Friday's first round and Sunday's second round unwatched
  try {
    const sun = finalGame(t.T('West-8'), t.T('West-1'), t.T('West-1')); sun.id = 'r2-West-1';
    t.docs['20270322'] = { events: [], fetchedAt: ts(Date.now()) };
    t.docs[SUN] = t.day([sun]);
    vm.runInThisContext('_catchUpDone = "room1|' + SUN + '"; _emptyDaysConfirmed.add("20270322");');
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(300);
    assert.equal(t.app.S.bracket.West[0], 'West-1');
    assert.equal(t.app.S.bracket.West[8], 'West-1', 'the second-round winner, known only after the first-round slots were filled');
    assert.equal(past(t, '20270322').filter(d => d === SUN).length, 1, 'no day is read twice');
  } finally { t.done(); }
});

test('a game this session already placed or holds as waiting is left to its owner', async () => {
  const t = setup();
  try {
    vm.runInThisContext('_advancedFinals.add("r1-West-1")');
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(200);
    assert.equal(t.app.S.bracket.West[0], null, 'emptied after this phone filled it: the poll and the room own that one');
    assert.equal(t.app.S.bracket.West[1], 'West-8');
  } finally { t.done(); }
});

test('a slot the commissioner decided is not open: the feed does not overrule it', async () => {
  const t = setup();
  try {
    t.app.S.bracket.West[0] = 'West-16';
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick(200);
    assert.equal(t.app.S.bracket.West[0], 'West-16');
    assert.ok(!t.resultReads.includes('r1-West-1'));
  } finally { t.done(); }
});

test('a day that cannot be read ends the walk; it is tried again after two minutes, not on the next tick', async () => {
  const t = setup();
  try {
    t.relayAnswer = () => null; // Saturday has no document and the relay cannot say
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(60);
    assert.deepEqual(t.relay, [SAT]);
    assert.equal(winners(t.app), 16);
    t.intervals[0](); await tick(60);
    assert.deepEqual(t.relay, [SAT], 'not asked again on the next tick');
    vm.runInThisContext('_openWalkAt = Date.now() - 3 * 60 * 1000');
    t.relayAnswer = () => [t.nit];
    t.intervals[0](); await tick(200);
    assert.equal(winners(t.app), 32);
  } finally { t.done(); }
});

test('days read from the on-device copy: what is there is used, and the walk is made again later', async () => {
  const t = setup();
  try {
    t.fromCache = true;
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(200);
    assert.equal(winners(t.app), 32);
    assert.equal(t.app.eval('_openWalkDone'), null, 'not done for the session');
    assert.ok(t.app.eval('_openWalkAt') > 0);
  } finally { t.done(); }
});

test('the room is left during the walk: no more days are read and nothing is filled', async () => {
  const t = setup();
  try {
    t.onRead = (d) => { if (d === SAT) t.app.roomId = 'room2'; };
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(200);
    assert.deepEqual(past(t), [SAT]);
    assert.equal(winners(t.app), 16);
  } finally { t.app.roomId = 'room1'; t.done(); }
});

test('not on the Live tab, a day picked, or the room document not in yet: no walk', async () => {
  const t = setup();
  try {
    await t.app.catchUpOpenSlots(); // no timer: not on the Live tab
    t.app.startLiveRefresh();
    t.app.S.liveScoresDate = FRI;
    await t.app.catchUpOpenSlots();
    t.app.S.liveScoresDate = null;
    vm.runInThisContext('_lastSyncedState = null');
    await t.app.catchUpOpenSlots();
    assert.deepEqual(past(t), []);
  } finally { t.app.S.liveScoresDate = null; t.done(); }
});

test('six days in a row without a tournament game end the walk', async () => {
  const t = setup({ today: '20270330' }); // a Tuesday; the fixture has no games after Friday 03/19
  try {
    t.docs['20270330'] = { events: [], fetchedAt: ts(Date.now()) };
    vm.runInThisContext('_catchUpDone = "room1|20270329"; _emptyDaysConfirmed.add("20270330");');
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(200);
    assert.equal(t.relay.length, 6);
    assert.equal(winners(t.app), 16);
  } finally { t.done(); }
});

test('outside March and April nothing is read', async () => {
  const t = setup({ today: '20270502' });
  try {
    t.docs['20270502'] = { events: [], fetchedAt: ts(Date.now()) };
    vm.runInThisContext('_catchUpDone = "room1|20270501"; _emptyDaysConfirmed.add("20270502");');
    t.app.startLiveRefresh();
    t.intervals[0](); await tick(120);
    assert.equal(t.relay.length + past(t, '20270502').length, 0);
  } finally { t.done(); }
});
