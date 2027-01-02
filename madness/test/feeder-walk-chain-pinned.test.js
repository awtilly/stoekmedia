const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * One missed game found by the look-back can free a chain: the second-round final that waited on it, and then the
 * Sweet 16 final that waited on that one. The waiting finals are tried in the order they were set aside, so when
 * the later game was set aside first, one pass frees only the earlier one. The walk goes on trying for as long as
 * the waiting list gets shorter: everything lands in the same walk, not one game per 30-second score check.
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

test('a chain set aside in the wrong order (the later final first) is freed whole by the one walk that finds the missed game', async () => {
  const t = setup();
  try {
    t.wait(t.s16); t.wait(t.sat); // the Sweet 16 final was set aside before the second-round final
    vm.runInThisContext('liveRefreshTimer = 2');
    await t.app.catchUpWaitingFeeders();
    assert.equal(t.app.S.bracket.South[1], 'South-8', 'the missed first-round winner');
    assert.equal(t.app.S.bracket.South[8], 'South-1', 'the second-round final');
    assert.equal(t.app.S.bracket.South[12], 'South-1', 'and the Sweet 16 final, without another score check');
    assert.equal(vm.runInThisContext('_pendingAdvance.size'), 0);
  } finally { vm.runInThisContext('liveRefreshTimer = null'); t.done(); }
});
