const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');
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

/*
 * The walk for open slots (catchup-open-slots.test.js), line by line: what keeps it from starting twice, how far
 * back it goes, when it gives a first-round slot up, and what counts as a finished game. The set-up above is the
 * one of catchup-open-slots.test.js.
 */
const inPlay = (g) => Object.assign({}, g, { state: 'in', completed: false, statusName: 'IN PROGRESS' });

test('another walk already under way (this one, or the one for waiting finals): nothing is read', async () => {
  for (const mark of ['_openWalkBusy', '_feederWalkBusy', '_catchUpBusy']) {
    const t = setup();
    try {
      t.app.startLiveRefresh();
      await tick();
      vm.runInThisContext(mark + ' = true');
      await t.app.catchUpOpenSlots();
      await tick(60);
      assert.deepEqual(past(t), [], mark);
      assert.equal(winners(t.app), 16, mark);
    } finally { vm.runInThisContext(mark + ' = false'); t.done(); }
  }
});

test('a pool without a team list: the walk ends quietly', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    const teams = t.app.S.teams;
    t.app.S.teams = null;
    await assert.doesNotReject(() => t.app.catchUpOpenSlots());
    t.app.S.teams = teams;
    assert.deepEqual(past(t), []);
  } finally { t.done(); }
});

test('a second tick while a day is still being read does not start a second walk', async () => {
  const t = setup();
  try {
    let again = null;
    t.onRead = (d) => { if (d === SAT && !again) again = t.app.catchUpOpenSlots(); };
    t.app.startLiveRefresh();
    await tick();
    await t.app.catchUpOpenSlots();
    await again;
    await tick(200);
    assert.deepEqual(past(t), [SAT, FRI, THU], 'each day once');
    assert.equal(winners(t.app), 32);
    assert.equal(t.app.eval('_openWalkBusy'), false);
  } finally { t.done(); }
});

test('the Live tab is left, or a day is picked, while a day is being read: nothing more is read and nothing filled', async () => {
  for (const leave of ['tab', 'day']) {
    const t = setup();
    try {
      t.app.startLiveRefresh();
      await tick();
      t.onRead = (d) => { if (d !== SAT) return; if (leave === 'tab') vm.runInThisContext('liveRefreshTimer = null'); else t.app.S.liveScoresDate = FRI; };
      await t.app.catchUpOpenSlots();
      await tick(100);
      assert.deepEqual(past(t), [SAT], leave);
      assert.equal(winners(t.app), 16, leave);
      assert.equal(t.app.eval('_openWalkBusy'), false, leave);
      assert.equal(t.app.eval('_openWalkDone'), null, leave + ': not done for the session, the next visit walks');
    } finally { t.app.S.liveScoresDate = null; t.done(); }
  }
});

test('a day that cannot be read after a day that filled slots: the walk ends there and the day is asked once', async () => {
  const t = setup();
  try {
    delete t.docs[THU];
    t.relayAnswer = (d) => d === THU ? null : [t.nit];
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(300);
    assert.equal(winners(t.app), 32, 'Friday was readable and is used');
    assert.deepEqual(t.relay.filter(d => d === THU), [THU], 'no second pass in the same walk');
    assert.equal(t.app.eval('_openWalkDone'), null);
    assert.ok(t.app.eval('_openWalkAt') > 0);
  } finally { t.done(); }
});

test('the walk goes back 21 days at most', async () => {
  const today = '20270425';
  const t = setup({ today });
  try {
    t.docs[today] = { events: [], fetchedAt: ts(Date.now()) };
    vm.runInThisContext('_catchUpDone = "room1|20270424"; _emptyDaysConfirmed.add("' + today + '");');
    // every earlier day has a tournament game that is not over: no quiet day, and nothing to fill
    const live = inPlay(finalGame(t.T('South-16'), t.T('East-16'), t.T('East-16')));
    for (let d = 20270401; d <= 20270424; d++) t.docs[String(d)] = t.day([Object.assign({}, live, { id: 'live-' + d })]);
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(400);
    assert.equal(past(t, today).length, 21);
    assert.equal(past(t, today)[20], '20270404');
    assert.equal(winners(t.app), 16);
    assert.deepEqual(t.relay, []);
  } finally { t.done(); }
});

test('five quiet days after a tournament day do not end the walk: the count starts again at every tournament day', async () => {
  const today = '20270326';
  const t = setup({ today });
  try {
    t.docs[today] = { events: [], fetchedAt: ts(Date.now()) };
    vm.runInThisContext('_catchUpDone = "room1|20270325"; _emptyDaysConfirmed.add("' + today + '");');
    const live = inPlay(finalGame(t.T('South-16'), t.T('East-16'), t.T('East-16'))); live.id = 'live-25';
    t.docs['20270325'] = t.day([live]); // then 03/24 to 03/20 without a tournament game, then Friday 03/19
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(400);
    assert.equal(winners(t.app), 32, 'Friday, the sixth day after the last tournament day, is reached');
    assert.equal(t.relay.length, 5);
  } finally { t.done(); }
});

test('first-round games on today\'s list: a first-round slot is given up on the first earlier day without one', async () => {
  const t = setup({ today: THU, thursdayIn: false });
  try {
    t.app.S.bracket.South[0] = 'South-1';
    const playin = (id, a, b) => { const g = finalGame(t.T(a), t.T(b), t.T(a)); g.id = id; return g; };
    t.docs[THU] = { events: [inPlay(t.thu[1])], fetchedAt: ts(Date.now()) }; // a first-round game being played today
    t.docs[WED] = t.day([playin('ff-2', 'West-16', 'East-15')]);
    t.docs[TUE] = t.day([playin('ff-1', 'East-16', 'West-15')]);
    vm.runInThisContext('_catchUpDone = "room1|' + WED + '";');
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(300);
    assert.deepEqual(past(t, THU), [WED]);
  } finally { t.done(); }
});

test('only a First Four game on today\'s list: the first-round slots are kept open past a day of First Four games', async () => {
  const t = setup({ today: WED, thursdayIn: false });
  try {
    t.app.S.bracket.South[0] = 'South-1';
    const playin = (id, a, b) => { const g = finalGame(t.T(a), t.T(b), t.T(a)); g.id = id; return g; };
    t.docs[WED] = { events: [inPlay(playin('ff-2', 'West-16', 'East-15'))], fetchedAt: ts(Date.now()) };
    t.docs[TUE] = t.day([playin('ff-1', 'East-16', 'West-15')]);
    vm.runInThisContext('_catchUpDone = "room1|' + TUE + '";');
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(300);
    assert.ok(past(t, WED).length + t.relay.length > 1, 'the walk goes on past Tuesday');
    assert.equal(past(t, WED)[0], TUE);
  } finally { t.done(); }
});

test('an earlier day\'s game that is not over, or is over but not a tournament game, fills nothing', async () => {
  const t = setup();
  try {
    t.docs[FRI] = t.day(t.fri.map(g => g.id === 'r1-West-1' ? inPlay(g)
      : g.id === 'r1-West-2' ? Object.assign({}, g, { tournament: false })
      : g.id === 'r1-West-3' ? Object.assign({}, g, { state: 'in' }) : g));
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(300);
    assert.equal(t.app.S.bracket.West[0], null, 'still being played');
    assert.equal(t.app.S.bracket.West[7], null, 'not a tournament game');
    assert.equal(t.app.S.bracket.West[5], null, 'marked complete but not in the "post" state');
    assert.equal(winners(t.app), 16 + 13);
  } finally { t.done(); }
});

test('six rounds in a row unwatched, one team winning them all: six passes over the days held fill the bracket to the champion', async () => {
  const today = '20270410';
  const t = setup({ today });
  try {
    const S = t.app.S;
    S.ffPairs = [['West', 'South'], ['East', 'Midwest']];
    for (const r of ['South', 'East', 'Midwest', 'West']) for (let gi = 0; gi < 15; gi++) S.bracket[r][gi] = r + '-1';
    S.bracket.West[1] = 'West-8'; S.bracket.West[9] = 'West-4'; S.bracket.West[13] = 'West-2';
    for (const gi of [0, 8, 12, 14]) S.bracket.West[gi] = null;
    S.bracket.ff = [null, 'East-1', null];
    t.docs[today] = { events: [], fetchedAt: ts(Date.now()) };
    vm.runInThisContext('_catchUpDone = "room1|20270409"; _emptyDaysConfirmed.add("' + today + '");');
    const chain = ['West-16', 'West-8', 'West-4', 'West-2', 'South-1', 'East-1'];
    chain.forEach((other, i) => {
      const g = finalGame(t.T(other), t.T('West-1'), t.T('West-1')); g.id = 'chain-' + i;
      t.docs[String(20270404 + i)] = t.day([g]);
    });
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(1500);
    assert.deepEqual([0, 8, 12, 14].map(gi => S.bracket.West[gi]), ['West-1', 'West-1', 'West-1', 'West-1']);
    assert.deepEqual(S.bracket.ff, ['West-1', 'East-1', 'West-1']);
    assert.equal(past(t, today).filter(d => d === '20270404').length, 1, 'each day read once');
  } finally { delete t.app.S.ffPairs; t.done(); }
});

test('a repeated pass reads no day again, also a day the app does not keep (a game on it never ended)', async () => {
  const today = '20270322';
  const t = setup({ today }); // Monday: Friday's first round and Sunday's second round unwatched
  try {
    const sun = finalGame(t.T('West-8'), t.T('West-1'), t.T('West-1')); sun.id = 'r2-West-1';
    const stuck = inPlay(finalGame(t.T('South-16'), t.T('East-16'), t.T('East-16'))); stuck.id = 'stuck-sat';
    t.docs[today] = { events: [], fetchedAt: ts(Date.now()) };
    t.docs[SUN] = t.day([sun]);
    t.docs[SAT] = t.day([stuck]);
    vm.runInThisContext('_catchUpDone = "room1|' + SUN + '"; _emptyDaysConfirmed.add("' + today + '");');
    t.app.startLiveRefresh();
    await tick();
    t.intervals[0](); await tick(400);
    assert.equal(t.app.S.bracket.West[8], 'West-1', 'filled by the second pass');
    assert.equal(past(t, today).filter(d => d === SAT).length, 1);
    assert.equal(past(t, today).filter(d => d === SUN).length, 1);
  } finally { t.done(); }
});
