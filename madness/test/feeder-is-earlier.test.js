const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * A finished game that cannot be placed because the game before it is missing makes the app look back for that
 * earlier game, unless the earlier game is in today's list (then the ordinary score check owns it). "In today's list"
 * was: any of today's finals won by one of the waiting game's teams. A LATER game of that team matched too (the
 * Sweet 16 final of a team whose second-round game is the one waiting). The later game waits too and is walked for
 * its own two teams, so a missed game of the waiting game's WINNER was still found; a missed game of its LOSER was
 * not, and both finals stayed out. Only a game of an earlier round is a feeder; the round two teams can meet in follows from their regions and seeds.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 40); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0; _openWalkDone = null; _openWalkBusy = false; _openWalkAt = 0;';
const TODAY = '20270325'; // Thursday of the Sweet 16
const SAT = '20270320', THU = '20270318';

function setup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const before = (d) => vm.runInThisContext('dayBefore("' + d + '")');
  vm.runInThisContext('_lastSyncedState = "{}"; _catchUpDone = "room1|' + before(TODAY) + '";'); // the ordinary catch-up is done
  const T = id => app.S.teams.find(t => t.id === id);
  // Thursday of the first round: South-8 beat South-9, nobody had it open -> South[1] is empty (South-1's own game is in)
  const thu = finalGame(T('South-9'), T('South-8'), T('South-8')); thu.id = 'thu-8v9';
  // Saturday: South-1 beat South-8 in the second round (South[8]); it waits on South[1], the game of the team that LOST it
  const sat = finalGame(T('South-8'), T('South-1'), T('South-1')); sat.id = 'sat-1v8';
  // today: South-1 beat South-4 in the Sweet 16 (South[12]); it waits on South[8]
  const s16 = finalGame(T('South-4'), T('South-1'), T('South-1')); s16.id = 's16-1v4';
  app.S.bracket.South[0] = 'South-1';
  app.S.bracket.South[9] = 'South-4';
  const day = (events) => ({ events, fetchedAt: ts(Date.now() - 86400000) });
  const docs = { [TODAY]: { events: [], fetchedAt: ts(Date.now() - 60000) }, [SAT]: day([sat]), [THU]: day([thu]) };
  const t = { app, thu, sat, s16, docs, T, reads: [], sets: [], relay: [], intervals: [] };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  app.scoreboardDay = () => TODAY;
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') { t.reads.push(id); return { exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }; }
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: app.S.bracket }) }) };
    },
    collection: () => ({ doc: (gid) => ({ get: async () => ({ exists: false }), set: async () => { t.sets.push(gid); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  app.autoResolvePlayIns = () => {};
  app.catchUpOpenSlots = async () => {}; // the walk for open slots would find the missed game too: this file is about the feeder walk
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard; t.realParse = app.ncaa.parseScoreboard;
  app.ncaa.fetchScoreboard = async (d) => { t.relay.push(d); return []; }; // a day without a document: no games
  app.ncaa.parseScoreboard = (x) => x;
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.wait = (g) => { globalThis.__waitingGame = g; vm.runInThisContext('_pendingAdvance.set(globalThis.__waitingGame.id, globalThis.__waitingGame)'); };
  t.live = (list) => { globalThis.__liveList = list; vm.runInThisContext('liveScores = globalThis.__liveList'); };
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse;
    delete globalThis.__waitingGame; delete globalThis.__liveList;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}

test('the round two teams can meet in follows from region and seed', () => {
  const t = setup();
  try {
    const round = (a, b) => { globalThis.__g = finalGame(t.T(a), t.T(b), t.T(b)); return vm.runInThisContext('meetRound(globalThis.__g)'); };
    assert.equal(round('South-16', 'South-1'), 1);
    assert.equal(round('South-9', 'South-8'), 1);
    assert.equal(round('South-8', 'South-1'), 2);
    assert.equal(round('South-4', 'South-1'), 3);
    assert.equal(round('South-13', 'South-16'), 3);
    assert.equal(round('South-2', 'South-1'), 4);
    assert.equal(round('South-15', 'South-9'), 4);
    assert.equal(round('East-1', 'South-1'), 5);
    const g = finalGame(t.T('South-2'), t.T('South-1'), t.T('South-1')); g.away.ncaaId = 'not-in-this-pool';
    globalThis.__g = g;
    assert.equal(vm.runInThisContext('meetRound(globalThis.__g)'), null);
  } finally { delete globalThis.__g; t.done(); }
});

test('a LATER final of the same team in today\'s list is not the feeder of the waiting game', () => {
  const t = setup();
  try {
    t.wait(t.sat); t.wait(t.s16);
    t.live([t.s16]);
    assert.equal(vm.runInThisContext('feederIsToday')(t.sat), false, 'the Sweet 16 final is no feeder of the second-round game');
    assert.deepEqual(vm.runInThisContext('waitingFinals().map(g => g.id).sort()'), ['s16-1v4', 'sat-1v8']);
  } finally { t.done(); }
});

test('an EARLIER final in today\'s list still is: the score check owns that one and no day before is read', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.live([t.thu]); // the first-round game, finished today and not placed yet
    assert.equal(vm.runInThisContext('feederIsToday')(t.sat), true);
    vm.runInThisContext('liveRefreshTimer = 2');
    await t.app.catchUpWaitingFeeders();
    assert.deepEqual(t.reads, []);
    // and the waiting game's own later game is the one that waits on it, not the other way round
    t.live([t.sat]);
    assert.equal(vm.runInThisContext('feederIsToday')(t.s16), true);
  } finally { vm.runInThisContext('liveRefreshTimer = null'); t.done(); }
});

test('Sweet 16 evening: a second-round final waits on the missed first-round game of the team that lost it, the winner\'s Sweet 16 final is in the list: all three land', async () => {
  const t = setup();
  try {
    t.docs[TODAY].events = [t.s16];
    t.wait(t.sat);
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[12], null, 'the Sweet 16 final cannot be placed yet');
    t.intervals[0]();
    await tick(60);
    assert.ok(t.reads.includes(THU), 'the walk went back to the first-round Thursday');
    assert.equal(t.app.S.bracket.South[1], 'South-8', 'the missed first-round winner');
    assert.equal(t.app.S.bracket.South[8], 'South-1', 'the second-round final that waited on it');
    assert.equal(t.app.S.bracket.South[12], 'South-1', 'and today\'s Sweet 16 final');
  } finally { t.done(); }
});

test('a game with a team the pool does not know keeps the old rule', () => {
  const t = setup();
  try {
    t.wait(t.sat);
    const odd = finalGame(t.T('South-4'), t.T('South-1'), t.T('South-1')); odd.id = 'odd'; odd.away.ncaaId = 'not-in-this-pool';
    t.live([odd]);
    // its round is unknown: as before, a final won by a team of the waiting game counts when it waits on a feeder itself
    assert.equal(vm.runInThisContext('feederIsToday')(t.sat), vm.runInThisContext('finalWaitsOnFeeder')(odd));
  } finally { t.done(); }
});
