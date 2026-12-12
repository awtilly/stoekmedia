const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp, finalGame } = require('./_harness');

/*
 * The overnight catch-up fills a slot quietly: no gameResult is written, so every phone that walks the day before
 * counts as the first reporter and saves. A first reporter is not on the 30 s re-check list, so when another phone's
 * save emptied that slot again, no phone looked a second time and the winner stayed missing until the app was
 * reopened. A quiet fill is now re-checked like a non-first reporter's fill.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async (n) => { for (let i = 0; i < (n || 6); i++) await new Promise(r => setImmediate(r)); };
const RESET = '_unsyncedAdvances.clear(); _pendingAdvance.clear(); _reportedFinals.clear(); _advancedFinals.clear();' +
  ' _catchUpDone = null; _catchUpBusy = false; liveScores = []; _checkFinalsChain = Promise.resolve();';

function setup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  vm.runInThisContext('_lastSyncedState = "{}"');
  const T = id => app.S.teams.find(t => t.id === id);
  const late = finalGame(T('South-16'), T('South-1'), T('South-1'));
  late.id = 'late-game-recheck';
  const docs = {
    '20270320': { events: [], fetchedAt: ts(Date.now()) },
    '20270319': { events: [late], fetchedAt: ts(Date.now() - 4 * 3600000) },
  };
  const t = { app, late, sets: [], roomReads: 0, remoteBracket: null };
  app.roomId = 'room1';
  t.realDay = app.scoreboardDay;
  app.scoreboardDay = () => '20270320';
  app.db = { collection: (name) => ({ doc: (id) => ({
    onSnapshot: (ok) => { ok({ exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] }); return () => {}; },
    get: async () => {
      if (name === 'scoreboard') return { exists: !!docs[id], metadata: { fromCache: false }, data: () => docs[id] };
      t.roomReads++;
      return { exists: true, data: () => ({ state: JSON.stringify({ bracket: t.remoteBracket || app.S.bracket }) }) };
    },
    collection: () => ({ doc: (gid) => ({
      get: async () => ({ exists: false }),
      set: async () => { t.sets.push(gid); }
    }) })
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.getMyPlayerId = () => 'p1';
  app.syncGames = () => {};
  app.autoResolvePlayIns = () => {};
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  t.realFetch = app.ncaa.fetchScoreboard;
  app.ncaa.fetchScoreboard = async () => null;
  const realTimers = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
  globalThis.setTimeout = () => 1;
  globalThis.setInterval = () => 2;
  globalThis.clearInterval = () => {}; globalThis.clearTimeout = () => {};
  t.done = () => {
    app.stopLiveRefresh();
    Object.assign(globalThis, realTimers);
    app.scoreboardDay = t.realDay;
    app.ncaa.fetchScoreboard = t.realFetch;
    vm.runInThisContext('_lastSyncedState = null; ' + RESET);
  };
  return t;
}
const listed = () => vm.runInThisContext('_unsyncedAdvances.has("late-game-recheck")');
const graceOver = () => vm.runInThisContext('_unsyncedAdvances.get("late-game-recheck").since -= UNSYNCED_ADVANCE_GRACE_MS + 1000');

test('a slot filled by the quiet catch-up is put on the re-check list', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'the catch-up filled the slot');
    assert.equal(t.app.__calls.saveState, 1, 'and saved it');
    assert.deepEqual(t.sets, [], 'still no late gameResult');
    assert.equal(listed(), true, 'the fill is on the 30 s re-check list');
  } finally { t.done(); }
});

test('emptied by another phone\'s save: the next score check after the grace puts the winner back and saves', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    assert.equal(t.app.__calls.saveState, 1);
    // another phone's whole-room save arrives without the slot
    t.app.S.bracket.South[0] = null;
    t.remoteBracket = JSON.parse(JSON.stringify(t.app.S.bracket));
    graceOver();
    await t.app.checkGameFinals();
    await tick();
    assert.equal(t.app.S.bracket.South[0], 'South-1', 'the winner is back on this phone');
    assert.equal(t.roomReads, 1, 'the room was read once to look');
    assert.equal(t.app.__calls.saveState, 2, 'the room lacked it, so it is saved again');
    assert.equal(listed(), false, 'looked once: off the list');
    assert.deepEqual(t.sets, [], 'no gameResult, no push');
  } finally { t.done(); }
});

test('the room still has the winner: one read, no second save', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    graceOver();
    await t.app.checkGameFinals();
    await tick();
    assert.equal(t.roomReads, 1, 'one look at the room');
    assert.equal(t.app.__calls.saveState, 1, 'nothing to repair: no second save');
    assert.equal(listed(), false);
  } finally { t.done(); }
});

test('before the grace is over the room is not read', async () => {
  const t = setup();
  try {
    t.app.startLiveRefresh();
    await tick();
    await t.app.checkGameFinals();
    await tick();
    assert.equal(t.roomReads, 0, 'no room read inside the 30 s');
    assert.equal(listed(), true, 'still waiting for its look');
  } finally { t.done(); }
});
