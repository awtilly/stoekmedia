const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The look-back for a missed earlier game (see catchup-waiting-feeders.test.js), a few of its own lines asked
 * directly: it does not start while another look-back runs, it marks itself busy while it reads, it stops when the
 * Live tab is left or a day is picked during a read, what it remembers afterwards, and how many days it goes back.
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
const mark = (name) => vm.runInThisContext(name);
const walk = async (t) => { vm.runInThisContext('liveRefreshTimer = 2'); try { await t.app.catchUpWaitingFeeders(); } finally { vm.runInThisContext('liveRefreshTimer = null'); } };

test('no walk starts while another look-back is under way', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    vm.runInThisContext('_feederWalkBusy = true');
    await walk(t);
    assert.deepEqual(feederReads(t), [], 'a feeder walk is already running');
    vm.runInThisContext('_feederWalkBusy = false; _catchUpBusy = true');
    await walk(t);
    assert.deepEqual(feederReads(t), [], 'the overnight catch-up is running');
    vm.runInThisContext('_catchUpBusy = false');
    await walk(t);
    assert.ok(feederReads(t).includes(THU), 'with neither it runs');
  } finally { t.done(); }
});

test('the walk is marked busy while a day is being read, and not afterwards', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    const seen = [];
    t.onRead = () => seen.push(mark('_feederWalkBusy'));
    await walk(t);
    assert.ok(seen.length > 0);
    assert.ok(seen.every(v => v === true), 'busy at every read');
    assert.equal(mark('_feederWalkBusy'), false);
  } finally { t.done(); }
});

test('a walk that read every day from the server is done for the session: no retry time is set', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    await walk(t);
    assert.equal(t.app.S.bracket.South[0], 'South-1');
    assert.equal(typeof mark('_feederWalkDone'), 'string');
    assert.equal(mark('_feederWalkAt'), 0);
  } finally { t.done(); }
});

test('a walk over days from the on-device copy is not done: a retry time is set instead', async () => {
  const t = setup();
  try {
    t.wait(t.sat);
    t.fromCache = true;
    await walk(t);
    assert.equal(mark('_feederWalkDone'), null);
    assert.ok(mark('_feederWalkAt') > 0);
  } finally { t.done(); }
});

test('the Live tab left, or a day picked, while a day is being read: no further day is read', async () => {
  let t = setup();
  try {
    t.wait(t.sat);
    t.onRead = () => vm.runInThisContext('liveRefreshTimer = null');
    await walk(t);
    assert.equal(feederReads(t).length, 1, 'the Live tab was left');
    assert.equal(t.app.S.bracket.South[0], null);
  } finally { t.done(); }
  t = setup();
  try {
    t.wait(t.sat);
    t.onRead = () => { t.app.S.liveScoresDate = '20270301'; };
    await walk(t);
    assert.equal(feederReads(t).length, 1, 'another day was picked');
    assert.equal(t.app.S.bracket.South[0], null);
  } finally { t.app.S.liveScoresDate = null; t.done(); }
});

test('with the earlier game nowhere, the walk goes back 21 days and no further', async () => {
  const APRIL = '20270406'; // the morning after the title game
  const t = setup({ today: APRIL });
  try {
    for (const d of [SAT, FRI, THU]) delete t.docs[d];
    t.wait(t.sat);
    await walk(t);
    const days = t.reads.filter(d => d !== APRIL);
    assert.equal(days.length, 21);
    assert.equal(days[0], '20270405');
    assert.equal(days[20], '20270316');
  } finally { t.done(); }
});
