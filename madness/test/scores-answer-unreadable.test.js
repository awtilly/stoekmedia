const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * Two safety nets around reading a day's scores: the check of an empty day through the relay, and the morning
 * catch-up of the night before. Both must survive an answer that cannot be read at all (the reading itself throws):
 * the page says "Scores unavailable" instead of "No games found", nothing stays marked as "being asked", and the
 * next try works. No test reached those two catch blocks (found by listing the lines the whole suite never runs).
 * No real answer is known that makes the reader throw; the tests make it throw by hand. No app code changes.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 10); i++) await new Promise(r => setImmediate(r)); };
const RESET = 'liveScores = []; _liveScoresDay = null; liveLastError = false; _reportedFinals.clear(); _pendingAdvance.clear(); ' +
  '_unsyncedAdvances.clear(); _advancedFinals.clear(); _catchUpDone = null; _pastDays.clear(); _catchUpBusy = false; _catchUpRelayAt = 0; ' +
  '_checkFinalsChain = Promise.resolve(); _emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; _emptyDayCheckedAt = 0; _emptyDaysChecking.clear();';

function timersOff() {
  const real = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval };
  globalThis.setTimeout = () => 1; globalThis.setInterval = () => 2; globalThis.clearTimeout = () => {}; globalThis.clearInterval = () => {};
  return () => Object.assign(globalThis, real);
}

/* ── the empty-day check ── */
const ONE_GAME = { games: [{ game: {
  gameID: '991', gameState: 'live', currentPeriod: '2nd', contestClock: '5:00', bracketId: '201',
  away: { names: { short: 'Away U', seo: 'away-u', char6: 'AWAY' }, score: '50', seed: '16' },
  home: { names: { short: 'Home U', seo: 'home-u', char6: 'HOME' }, score: '61', seed: '1' }
} }] };

function emptyDaySetup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const t = { app, listener: null, asked: [], unreadable: true };
  app.db = { collection: () => ({ doc: () => ({ onSnapshot: (ok) => { t.listener = ok; return () => {}; } }) }) };
  app.autoResolvePlayIns = () => {};
  t.realCatchUp = app.catchUpYesterdaysFinals;
  app.catchUpYesterdaysFinals = () => {}; // the catch-up has its own tests below
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  app.syncGames = () => {};
  t.realFetch = app.ncaa.fetchScoreboard;
  t.realParse = app.ncaa.parseScoreboard;
  app.ncaa.fetchScoreboard = async (day) => { t.asked.push(day); return ONE_GAME; };
  app.ncaa.parseScoreboard = (data) => { if (t.unreadable) throw new TypeError('cannot read this answer'); return t.realParse.call(app.ncaa, data); };
  const timersBack = timersOff();
  t.doc = (events) => t.listener({ exists: true, metadata: { fromCache: false }, data: () => ({ events, fetchedAt: ts(Date.now()) }) });
  t.done = () => { app.stopLiveRefresh(); timersBack(); app.catchUpYesterdaysFinals = t.realCatchUp; app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse; vm.runInThisContext(RESET); };
  return t;
}

test('an empty day whose relay answer cannot be read says "Scores unavailable" and the day is not taken for an off day', async () => {
  const t = emptyDaySetup();
  try {
    t.app.S.liveScoresDate = '20270319';
    t.app.startLiveRefresh();
    t.doc([]);
    await tick();
    assert.deepEqual(t.asked, ['20270319']);
    assert.equal(t.app.eval('liveLastError && liveScores.length === 0'), true, 'the "Scores unavailable" card, not "No games found"');
    assert.equal(t.app.eval('_emptyDaysConfirmed.has("20270319")'), false);
    assert.equal(t.app.eval('_emptyDaysChecking.size'), 0, 'the day is not left marked as being asked');
  } finally { t.done(); }
});

test('it is not asked again with every empty document, and the try after two minutes shows the games', async () => {
  const t = emptyDaySetup();
  try {
    t.app.S.liveScoresDate = '20270319';
    t.app.startLiveRefresh();
    t.doc([]);
    await tick();
    t.doc([]); t.doc([]);
    await tick();
    assert.equal(t.asked.length, 1, 'inside two minutes: one request');
    t.unreadable = false;
    vm.runInThisContext('_emptyDayCheckedAt = Date.now() - 2 * 60 * 1000 - 1');
    t.doc([]);
    await tick();
    assert.equal(t.asked.length, 2);
    assert.equal(t.app.eval('liveScores.length'), 1, 'the relay\'s game is on the page');
    assert.equal(t.app.eval('liveLastError'), false);
  } finally { t.done(); }
});

/* ── the morning catch-up ── */
function catchUpSetup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  vm.runInThisContext('_lastSyncedState = "{}"; _emptyDaysConfirmed.add("20270320");');
  const T = id => app.S.teams.find(x => x.id === id);
  const late = finalGame(T('South-16'), T('South-1'), T('South-1'));
  late.id = 'late-game-unreadable';
  const t = { app, late, docs: { '20270320': { events: [], fetchedAt: ts(Date.now()) } }, relay: [], warned: [], unreadable: true };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  app.scoreboardDay = () => '20270320';
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!t.docs[id], metadata: { fromCache: false }, data: () => t.docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') return { exists: !!t.docs[id], metadata: { fromCache: false }, data: () => t.docs[id] };
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: app.S.bracket }) }) };
    },
    collection: () => ({ doc: () => ({ get: async () => ({ exists: false }), set: async () => {} }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  app.autoResolvePlayIns = () => {};
  app.catchUpOpenSlots = async () => {};
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard;
  t.realParse = app.ncaa.parseScoreboard;
  app.ncaa.fetchScoreboard = async (day) => { t.relay.push(day); return { games: [{}] }; };
  app.ncaa.parseScoreboard = (data) => { if (t.unreadable) throw new TypeError('cannot read this answer'); return t.realParse.call(app.ncaa, data); };
  t.realWarn = console.warn;
  console.warn = (...a) => { t.warned.push(String(a[0])); };
  const timersBack = timersOff();
  t.done = () => {
    app.stopLiveRefresh(); timersBack(); console.warn = t.realWarn;
    app.scoreboardDay = t.realDay; app.ncaa.fetchScoreboard = t.realFetch; app.ncaa.parseScoreboard = t.realParse;
    vm.runInThisContext(RESET + ' _lastSyncedState = null;');
  };
  return t;
}

test('the morning catch-up survives an answer it cannot read: nothing is filled, and it is free to run again', async () => {
  const t = catchUpSetup();
  try {
    t.app.startLiveRefresh();   // opening the Live tab starts the catch-up, without a catch of its own: it must not reject
    await tick();
    assert.deepEqual(t.relay, ['20270319'], 'no document for the night before: the relay was asked');
    assert.equal(t.warned.length, 1);
    assert.match(t.warned[0], /catch-up failed/);
    assert.equal(t.app.S.bracket.South[0], null);
    assert.equal(t.app.eval('_catchUpBusy'), false, 'not left marked as running');
    assert.equal(t.app.eval('_catchUpDone'), null, 'and not marked as done for the session');
  } finally { t.done(); }
});

test('the next try after that failure reads the night before and fills the bracket', async () => {
  const t = catchUpSetup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[0], null);
    t.docs['20270319'] = { events: [t.late], fetchedAt: ts(Date.now() - 4 * 3600000) };
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'the winner of the unwatched final is in the bracket');
    assert.equal(t.warned.length, 1, 'only the first try failed');
  } finally { t.done(); }
});
