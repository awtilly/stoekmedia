const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame, REGIONS } = require('./_harness');

/*
 * The walk for open slots (catchup-open-slots.test.js) at the Final Four: with the four regional champions in and
 * the semifinals unwatched, the Sunday between them and the title game finds both semifinal winners; the title
 * game slot is open once both are in.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 200); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); ' +
  '_catchUpBusy = false; _catchUpRelayAt = 0; liveScores = []; _checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; ' +
  '_feederWalkDone = null; _feederWalkBusy = false; _feederWalkAt = 0; _openWalkDone = null; _openWalkBusy = false; _openWalkAt = 0;';
const SUN = '20270404', SAT = '20270403', TUE = '20270406', MON = '20270405';

function setup(today) {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("' + today + '"); _catchUpDone = "room1|" + dayBefore("' + today + '");');
  const T = id => app.S.teams.find(t => t.id === id);
  for (const r of REGIONS) for (let gi = 0; gi < 15; gi++) app.S.bracket[r][gi] = r + '-1'; // every region decided, its 1 seed the champion
  const docs = { [today]: { events: [], fetchedAt: ts(Date.now()) } };
  const t = { app, T, docs, reads: [], relay: [], intervals: [], sets: [] };
  t.day = (events) => ({ events, fetchedAt: ts(Date.now() - 86400000) });
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay; app.scoreboardDay = () => today;
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') { t.reads.push(id); return { exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }; }
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: app.S.bracket }) }) };
    },
    collection: () => ({ doc: () => ({ get: async () => ({ exists: false }), set: async (x) => { t.sets.push(x); } }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {}; app.autoResolvePlayIns = () => {}; app.requestWakeLock = () => {}; app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard; t.realParse = app.ncaa.parseScoreboard;
  app.ncaa.fetchScoreboard = async (d) => { t.relay.push(d); return []; };
  app.ncaa.parseScoreboard = (x) => x;
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1; globalThis.setInterval = (fn) => { t.intervals.push(fn); return 2; };
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.done = () => {
    app.stopLiveRefresh(); Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay; app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}
// the two semifinals as the app itself pairs the regions: whichever pairing it uses, each game is between two champions
function semis(t) {
  const out = [];
  for (const [a, b] of [[0, 1], [2, 3]]) { const g = finalGame(t.T(REGIONS[a] + '-1'), t.T(REGIONS[b] + '-1'), t.T(REGIONS[a] + '-1')); g.id = 'semi-' + a; out.push(g); }
  return out;
}

test('the Sunday after unwatched semifinals: both semifinal winners land', async () => {
  const t = setup(SUN);
  try {
    t.docs[SAT] = t.day(semis(t));
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick();
    assert.deepEqual(t.app.S.bracket.ff.slice(0, 2).filter(Boolean).sort(), [REGIONS[0] + '-1', REGIONS[2] + '-1'].sort());
    assert.equal(t.app.S.bracket.ff[2] || null, null);
    assert.deepEqual(t.sets, [], 'no gameResult a day later');
  } finally { t.done(); }
});

test('semifinals in, the title game unwatched and nothing looked at Monday: the champion lands', async () => {
  const t = setup(TUE);
  try {
    t.app.S.bracket.ff[0] = REGIONS[0] + '-1'; t.app.S.bracket.ff[1] = REGIONS[2] + '-1';
    const title = finalGame(t.T(REGIONS[0] + '-1'), t.T(REGIONS[2] + '-1'), t.T(REGIONS[2] + '-1')); title.id = 'title';
    t.docs[MON] = t.day([title]);
    t.app.startLiveRefresh();
    t.intervals[0]();
    await tick();
    assert.equal(t.app.S.bracket.ff[2], REGIONS[2] + '-1');
    assert.deepEqual(t.reads.filter(d => d !== TUE), [MON], 'one day read');
  } finally { t.done(); }
});
