const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp } = require('./_harness');

/*
 * The empty-day guard keeps the scores a phone already has. A phone that opens the Live tab while the source is
 * failing has none: the first document it gets is the empty one, and it showed "No games found" on a game day.
 * The first empty document for a day is now confirmed once through the relay.
 */
const ts = (ms) => ({ toMillis: () => ms });
const tick = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const RESET = 'liveScores = []; _liveScoresDay = null; liveLastError = false; _reportedFinals.clear(); _pendingAdvance.clear(); ' +
  '_emptyDaysConfirmed.clear(); _emptyDayUnconfirmed = null; _emptyDayCheckedAt = 0; _emptyDaysChecking.clear();';

const FAILING = () => ({ ok: true, json: async () => ({ games: [], upstreamStatus: 404 }) }); // the relay: "upstream answered 404"
const OFF_DAY = () => ({ ok: true, json: async () => ({ games: [] }) });                      // a plain 200 with no games
const ONE_GAME = () => ({ ok: true, json: async () => ({ games: [{ game: {
  gameID: '991', gameState: 'live', currentPeriod: '2nd', contestClock: '5:00', bracketId: '201',
  away: { names: { short: 'Away U', seo: 'away-u', char6: 'AWAY' }, score: '50', seed: '16' },
  home: { names: { short: 'Home U', seo: 'home-u', char6: 'HOME' }, score: '61', seed: '1' }
} }] }) });

function setup() {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext(RESET);
  const t = { app, listener: null, fetches: [], relay: FAILING };
  app.db = { collection: () => ({ doc: (id) => ({ onSnapshot: (ok) => { t.listener = ok; t.docId = id; return () => {}; } }) }) };
  app.autoResolvePlayIns = () => {};
  app.catchUpYesterdaysFinals = () => {};
  app.requestWakeLock = () => {};
  app.releaseWakeLock = () => {};
  app.syncGames = () => {};
  app.fetch = async (url) => { t.fetches.push(String(url)); const r = t.relay(); if (r instanceof Error) throw r; return r; };
  const real = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval, clearTimeout: globalThis.clearTimeout, clearInterval: globalThis.clearInterval };
  globalThis.setTimeout = () => 1; globalThis.setInterval = () => 2; globalThis.clearTimeout = () => {}; globalThis.clearInterval = () => {};
  t.doc = (events) => t.listener({ exists: true, metadata: { fromCache: false }, data: () => ({ events, fetchedAt: ts(Date.now()) }) });
  t.game = { id: 'g1', state: 'in', completed: false, tournament: true, away: { name: 'A', ncaaId: 'a' }, home: { name: 'B', ncaaId: 'b' } };
  t.outageCard = () => app.eval('liveLastError && liveScores.length === 0'); // renderLive: the "Scores unavailable" card instead of "No games found"
  t.done = () => { app.stopLiveRefresh(); Object.assign(globalThis, real); vm.runInThisContext(RESET); };
  return t;
}

/* What the notice does AFTER the relay has answered (live-empty-day-confirm.test.js stops at the answer). */

test('an outage that ends on a real off day: the documents after the relay\'s answer say "No games found", and it is not asked again', async () => {
  const t = setup();
  try {
    t.app.S.liveScoresDate = '20270323';
    t.app.startLiveRefresh();
    t.doc([]);
    await tick();
    assert.equal(t.outageCard(), true, 'the relay cannot say: "Scores unavailable"');
    t.relay = OFF_DAY;                    // the relay recovers: it really is an off day
    vm.runInThisContext('_emptyDayCheckedAt = Date.now() - 121000');
    t.doc([]);
    await tick();
    assert.equal(t.fetches.length, 2);
    assert.equal(t.outageCard(), false);
    t.doc([]);                            // the next minute's document
    assert.equal(t.outageCard(), false, 'still "No games found"');
    await tick();
    t.doc([]);
    await tick();
    assert.equal(t.outageCard(), false);
    assert.equal(t.app.eval('liveLastError'), false);
    assert.equal(t.fetches.length, 2, 'a confirmed off day is not asked about again');
    assert.equal(t.app.eval('_emptyDayUnconfirmed'), null);
  } finally { t.done(); }
});

test('an off day confirmed for ANOTHER day does not end the notice of the day the relay could not answer for', async () => {
  const t = setup();
  try {
    t.app.S.liveScoresDate = '20270319';
    t.app.startLiveRefresh();
    t.doc([]);
    await tick();
    assert.equal(t.outageCard(), true, 'the 19th: the relay cannot say');
    t.relay = OFF_DAY;
    t.app.S.liveScoresDate = '20270323';  // on to a real off day
    t.app.startLiveRefresh();
    t.doc([]);
    await tick();
    assert.equal(t.fetches.length, 2);
    assert.equal(t.outageCard(), false, 'the 23rd: "No games found"');
    t.relay = FAILING;
    t.app.S.liveScoresDate = '20270319';  // back to the 19th inside two minutes
    t.app.startLiveRefresh();
    t.doc([]);
    assert.equal(t.outageCard(), true, 'the notice is back at once, without waiting for the relay');
    await tick();
    assert.equal(t.fetches.length, 2, 'and the relay is not asked again inside two minutes');
    assert.equal(t.outageCard(), true);
  } finally { t.done(); }
});
