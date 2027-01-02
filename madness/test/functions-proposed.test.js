const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* docs/functions.proposed/ holds ready-to-copy versions of two Joe-only files: functions/ncaa-parse.js with
 * section 10 and functions/scoreboard.js with section 11 of docs/proposed-joe-only-changes.md applied. functions/
 * itself is not changed by this. From 2027-03-10 pollScoreboard runs every minute and every phone takes its games
 * from what these two files write, so the copies are run here: the parser on real payloads against the app's own
 * parser, the poller with stand-ins for Firestore and the network (it had never been run with section 11 in it). */
const PROPOSED = path.join(__dirname, '..', 'docs', 'functions.proposed');
const FUNCTIONS = path.join(__dirname, '..', 'functions');
const proposedParse = require(path.join(PROPOSED, 'ncaa-parse.js'));
const logic = require(path.join(FUNCTIONS, 'scoreboard-logic.js'));
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const CONF_IDS = ['6593973', '6593955', '6593746', '6593954'];
const FIRST_FOUR_ID = '6534592';
const lines = file => fs.readFileSync(file, 'utf8').split('\r\n').join('\n').split('\n');
const withoutNote = ls => ls.slice(ls.indexOf(' */') + 1); // the "PROPOSED COPY" note is the first comment block

test('proposed ncaa-parse: conference tournament games are not NCAA tournament games, the First Four game is', () => {
  const evs = proposedParse.parseScoreboard(fixture('ncaa-scoreboard-selection-sunday.json'));
  const conf = evs.filter(e => CONF_IDS.includes(e.id));
  assert.equal(conf.length, 4);
  for (const e of conf) { assert.equal(e.tournament, false, e.name); assert.equal(e.note, '', e.name); }
  const ff = evs.find(e => e.id === FIRST_FOUR_ID);
  assert.equal(ff.tournament, true);
  assert.equal(ff.note, 'NCAA Tournament - First Four'); // the feed spells it "First Four&#174;"
});

test('proposed ncaa-parse: same output as the parser in the app, on both real payloads', () => {
  const app = createApp();
  for (const name of ['ncaa-scoreboard-selection-sunday.json', 'ncaa-scoreboard-sample.json']) {
    const data = fixture(name);
    data.games.push({}, null, { game: { gameID: 'x', away: { names: { short: 'Only' } }, home: {} } });
    assert.deepEqual(proposedParse.parseScoreboard(data), app.ncaa.parseScoreboard(data), name);
  }
  assert.deepEqual(proposedParse.parseScoreboard(null), []);
});

/* The copies are built from the files in functions/. A later change there has to be carried over (rebuild the copy),
 * or copying the proposal back would undo it. Before the proposal is applied the two files differ in exactly the
 * lines of sections 10 / 11; once it is applied they are the same file. */
const CHANGED = {
  'ncaa-parse.js': { old: 4, add: 6 },
  'scoreboard.js': { old: 3, add: 8 },
  'index.js': { old: 1, add: 9 },
  'ncaa.js': { old: 1, add: 29, again: 5 }
};
for (const name of Object.keys(CHANGED)) {
  test('proposed ' + name + ': functions/' + name + ' plus the documented lines, nothing else', () => {
    const live = lines(path.join(FUNCTIONS, name));
    const whole = lines(path.join(PROPOSED, name));
    const prop = withoutNote(whole);
    if (live.join('\n') === prop.join('\n') || live.join('\n') === whole.join('\n')) return; // applied (with or without the note): the same file
    const onlyLive = live.filter(l => !prop.includes(l));
    const onlyProp = prop.filter(l => !live.includes(l));
    assert.equal(onlyLive.length, CHANGED[name].old, 'lines only in functions/' + name + ':\n' + onlyLive.join('\n'));
    assert.equal(onlyProp.length, CHANGED[name].add, 'lines only in the proposed copy:\n' + onlyProp.join('\n'));
    // nothing else of the functions/ file is dropped or moved: its other lines are all in the copy, in the same order
    const kept = live.filter(l => !onlyLive.includes(l));
    let i = 0;
    for (const l of prop) if (i < kept.length && l === kept[i]) i++;
    assert.equal(i, kept.length, 'first line of functions/' + name + ' not found in order: ' + kept[i]);
    // (`again`: added lines that read like a line the file already has, a blank line or a closing brace)
    assert.equal(prop.length - live.length, CHANGED[name].add - CHANGED[name].old + (CHANGED[name].again || 0));
  });
}

/* The poller, run as the scheduler would run it. Stand-ins: Firestore (a map of documents), fetch (an answer per
 * day), the scheduler wrapper (hands back the function). `scoreboard/_config {enabled:true}` switches it on outside
 * March. Before 4 am Eastern it polls two days: every day it asks for gets the same answer and the same checks. */
function runPoller(file, { docs = {}, answer }) {
  const store = Object.assign({ 'scoreboard/_config': { enabled: true } }, docs);
  const sets = [], warns = [], fetched = [];
  const db = { doc: p => ({
    get: async () => ({ exists: p in store, data: () => store[p] }),
    set: async d => { store[p] = d; sets.push({ path: p, doc: d }); }
  }) };
  const mods = {
    'firebase-functions/v2/scheduler': { onSchedule: (opts, fn) => fn },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'SERVER-TIME' } },
    './ncaa-parse': proposedParse,
    './scoreboard-logic': logic
  };
  const sandbox = {
    exports: {},
    require: n => { if (!(n in mods)) throw new Error('unexpected require: ' + n); return mods[n]; },
    fetch: async (url, opts) => { fetched.push({ url, opts }); return answer(url); },
    AbortSignal, Date,
    console: { warn: (...a) => warns.push(a.join(' ')), log() {}, error() {} }
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.exports.pollScoreboard().then(() => ({ store, sets, warns, fetched, days: logic.datesToPoll(new Date()) }));
}
const POLLER = path.join(PROPOSED, 'scoreboard.js');
const status = (code, body) => () => ({ status: code, ok: code >= 200 && code < 300, json: async () => body });
const cachedDay = (ymd, n) => ({ date: ymd, source: 'ncaa', fetchedAt: 'EARLIER', eventCount: n, events: Array.from({ length: n }, (_, i) => ({ id: 'g' + i })) });
const today = () => logic.datesToPoll(new Date());

test('proposed scoreboard.js: a 404 from upstream does not replace games that are already cached', async () => {
  const docs = {};
  for (const ymd of today()) docs['scoreboard/' + ymd] = cachedDay(ymd, 3);
  const r = await runPoller(POLLER, { docs, answer: status(404) });
  assert.equal(r.sets.length, 0, 'nothing written');
  for (const ymd of r.days) {
    assert.equal(r.store['scoreboard/' + ymd].eventCount, 3);
    assert.equal(r.store['scoreboard/' + ymd].fetchedAt, 'EARLIER'); // left to go stale: phones fall back to the relay
  }
  assert.equal(r.warns.length, r.days.length);
  assert.match(r.warns[0], /responded 404; keeping the 3 games already cached/);
});

test('proposed scoreboard.js: the same for a 403', async () => {
  const docs = {};
  for (const ymd of today()) docs['scoreboard/' + ymd] = cachedDay(ymd, 1);
  const r = await runPoller(POLLER, { docs, answer: status(403) });
  assert.equal(r.sets.length, 0);
});

test('proposed scoreboard.js: a 404 for a day with no document, or an empty one, is still written as an empty day', async () => {
  const none = await runPoller(POLLER, { answer: status(404) });
  assert.equal(none.sets.length, none.days.length);
  for (const s of none.sets) { assert.equal(s.doc.eventCount, 0); assert.deepEqual(s.doc.events, []); assert.equal(s.doc.fetchedAt, 'SERVER-TIME'); }
  const docs = {};
  for (const ymd of today()) docs['scoreboard/' + ymd] = cachedDay(ymd, 0);
  const empty = await runPoller(POLLER, { docs, answer: status(404) });
  assert.equal(empty.sets.length, empty.days.length);
  for (const s of empty.sets) assert.equal(s.doc.fetchedAt, 'SERVER-TIME');
});

test('proposed scoreboard.js: a good answer is written, parsed by the proposed parser, over whatever was cached', async () => {
  const docs = {};
  for (const ymd of today()) docs['scoreboard/' + ymd] = cachedDay(ymd, 9);
  const r = await runPoller(POLLER, { docs, answer: status(200, fixture('ncaa-scoreboard-selection-sunday.json')) });
  assert.equal(r.sets.length, r.days.length);
  for (const s of r.sets) {
    assert.match(s.path, /^scoreboard\/\d{8}$/);
    assert.equal(s.doc.eventCount, 5);
    assert.equal(s.doc.events.filter(e => e.tournament).length, 1, 'only the First Four game is a tournament game');
    assert.equal(s.doc.events.find(e => e.tournament).id, FIRST_FOUR_ID);
    assert.ok(!JSON.stringify(s.doc).includes('undefined'));
  }
  // a 200 with an empty list is a day without games: written as it is, also over cached games
  const off = await runPoller(POLLER, { docs, answer: status(200, { games: [] }) });
  assert.equal(off.sets.length, off.days.length);
  for (const s of off.sets) assert.equal(s.doc.eventCount, 0);
});

test('proposed scoreboard.js: a 500 or a request that throws writes nothing; every request has a time limit', async () => {
  const bad = await runPoller(POLLER, { answer: status(500) });
  assert.equal(bad.sets.length, 0);
  assert.equal(bad.warns.length, bad.days.length);
  const thrown = await runPoller(POLLER, { answer: () => { throw new Error('The operation was aborted due to timeout'); } });
  assert.equal(thrown.sets.length, 0);
  assert.equal(thrown.fetched.length, thrown.days.length, 'the next day is still asked for');
  assert.match(thrown.warns[0], /fetch failed: The operation was aborted due to timeout/);
  for (const f of bad.fetched) {
    assert.ok(f.opts.signal instanceof AbortSignal, 'a signal is passed');
    assert.match(f.url, /\/scoreboard\/basketball-men\/d1\/\d{4}\/\d{2}\/\d{2}$/);
  }
});

test('proposed scoreboard.js: switched off by scoreboard/_config {enabled:false}, nothing is asked or written', async () => {
  const r = await runPoller(POLLER, { docs: { 'scoreboard/_config': { enabled: false } }, answer: status(200, { games: [] }) });
  assert.equal(r.fetched.length, 0);
  assert.equal(r.sets.length, 0);
});

/* docs/functions.proposed/index.js = functions/index.js with section 12 applied (notifyGameFinal: the final goes to
 * the seats that are in the room, each token once, and a token document of a seat that is gone is deleted). Run as
 * Firestore would trigger it, with stand-ins for the Admin SDK and for sending. Sections 3 and 6 are not in it. */
function runIndex(file, { players, tokenDocs, result = {}, failing = [] }) {
  const sent = [], deleted = [], updates = [];
  const state = { players, games: [], teams: [] };
  const db = {
    doc: p => ({
      get: async () => p === 'rooms/R' ? { exists: true, data: () => ({ state: JSON.stringify(state) }) }
        : { exists: p.split('/').pop() in tokenDocs, data: () => ({ tokens: tokenDocs[p.split('/').pop()] }) },
      update: async u => { updates.push({ path: p, u }); }
    }),
    collection: p => ({ get: async () => {
      const docs = Object.keys(tokenDocs).map(id => ({ id, data: () => ({ tokens: tokenDocs[id] }), ref: { delete: async () => { deleted.push(id); } } }));
      return { empty: docs.length === 0, forEach: fn => docs.forEach(fn) };
    } })
  };
  const mods = {
    'firebase-functions/v2/firestore': { onDocumentUpdated: (p, fn) => fn, onDocumentCreated: (p, fn) => fn },
    'firebase-admin/messaging': { getMessaging: () => ({ sendEachForMulticast: async m => {
      sent.push(m);
      return { responses: m.tokens.map(t => failing.includes(t) ? { success: false, error: { code: 'messaging/registration-token-not-registered' } } : { success: true }) };
    } }) },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { arrayRemove: (...t) => ({ remove: t }) } },
    'firebase-admin/app': { initializeApp() {} },
    './scoreboard': { pollScoreboard: 'the poller' },
    './ncaa': { ncaa: 'the relay' }
  };
  const sandbox = { exports: {}, require: n => { if (!(n in mods)) throw new Error('unexpected require: ' + n); return mods[n]; }, console: { warn() {}, log() {}, error() {} } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  const event = { params: { roomId: 'R', gameId: 'G1' }, data: { data: () => Object.assign({ awayName: 'Duke', awayScore: 70, homeName: 'UMBC', homeScore: 74, winnerName: 'UMBC', isUpset: true }, result) } };
  return sandbox.exports.notifyGameFinal(event).then(() => ({ sent, deleted, updates, exported: sandbox.exports }));
}
const INDEX = path.join(PROPOSED, 'index.js');
const seats = ids => ids.map(id => ({ id, name: 'Player ' + id, teamIds: [] }));

test('proposed index.js: a final goes to the seats in the room; a token document of a seat that is gone is left out and deleted', async () => {
  const r = await runIndex(INDEX, { players: seats(['A', 'B']), tokenDocs: { A: ['a1'], B: ['b1', 'b2'], GONE: ['g1'] } });
  assert.equal(r.sent.length, 1);
  assert.deepEqual(Array.from(r.sent[0].tokens), ['a1', 'b1', 'b2']);
  assert.equal(r.sent[0].data.title, 'Game Final (UPSET!)');
  assert.equal(r.sent[0].data.body, 'Duke 70 - UMBC 74');
  assert.deepEqual(r.deleted, ['GONE']);
  assert.equal(r.exported.pollScoreboard, 'the poller'); // the other functions are still exported
  assert.equal(r.exported.ncaa, 'the relay');
  assert.equal(typeof r.exported.notifyDraftTurn, 'function');
});

test('proposed index.js: a phone whose token sits in two documents gets the final once', async () => {
  const r = await runIndex(INDEX, { players: seats(['A', 'B']), tokenDocs: { A: ['same', 'a1'], B: ['same', 'b1'] } });
  assert.equal(r.sent.length, 1);
  assert.deepEqual(Array.from(r.sent[0].tokens), ['same', 'a1', 'b1']);
  assert.deepEqual(r.deleted, []);
});

test('proposed index.js: only documents of seats that are gone: nothing is sent, they are deleted', async () => {
  const r = await runIndex(INDEX, { players: seats(['A']), tokenDocs: { OLD1: ['x'], OLD2: ['y'] } });
  assert.equal(r.sent.length, 0);
  assert.deepEqual(r.deleted.sort(), ['OLD1', 'OLD2']);
});

test('proposed index.js: a token the push service no longer knows is still taken out of the document it came from', async () => {
  const r = await runIndex(INDEX, { players: seats(['A', 'B']), tokenDocs: { A: ['a1'], B: ['dead', 'b1'] }, failing: ['dead'] });
  assert.equal(r.updates.length, 1);
  assert.equal(r.updates[0].path, 'rooms/R/fcmTokens/B');
  assert.deepEqual(Array.from(r.updates[0].u.tokens.remove), ['dead']);
});

/* docs/functions.proposed/ncaa.js = functions/ncaa.js with section 9 applied (the relay keeps each answer for 30 s
 * per instance and serves the last good one, up to 10 minutes old, while the upstream is in trouble). Run as an HTTPS
 * request would run it, with stand-ins for the request, the answer, the upstream and the clock. */
function relay(file) {
  const clock = { t: 1e12 };
  const upstream = { calls: [], answer: () => ({ status: 200, ok: true, text: async () => '{"games":[1]}' }) };
  const mods = {
    'firebase-functions/v2/https': { onRequest: (opts, fn) => fn },
    './scoreboard-logic': logic
  };
  const sandbox = {
    exports: {}, Map, String, JSON,
    require: n => { if (!(n in mods)) throw new Error('unexpected require: ' + n); return mods[n]; },
    fetch: async url => { upstream.calls.push(url); return upstream.answer(url); },
    Date: { now: () => clock.t },
    console: { warn() {}, log() {}, error() {} }
  };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  const get = async (p, method = 'GET') => {
    const res = { headers: {}, code: 0, body: null,
      set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; }, type() { return this; },
      json(o) { this.body = JSON.stringify(o); return this; }, send(b) { this.body = b; return this; } };
    await sandbox.exports.ncaa({ method, path: p }, res);
    return res;
  };
  return { clock, upstream, get };
}
const RELAY = path.join(PROPOSED, 'ncaa.js');
const DAY = '/scoreboard/basketball-men/d1/2027/03/18';
const trouble = { 429: () => ({ status: 429, ok: false }), 500: () => ({ status: 500, ok: false }), 404: () => ({ status: 404, ok: false }), thrown: () => { throw new Error('network down'); } };

test('proposed ncaa.js: a second request inside 30 seconds is answered from memory; after 30 seconds the upstream is asked again', async () => {
  const r = relay(RELAY);
  const a = await r.get(DAY);
  r.clock.t += 29000;
  const b = await r.get(DAY);
  assert.equal(r.upstream.calls.length, 1);
  assert.equal(a.code, 200); assert.equal(b.code, 200);
  assert.equal(b.body, a.body);
  assert.equal(b.headers['X-Cache'], 'hit');
  r.clock.t += 2000;
  r.upstream.answer = () => ({ status: 200, ok: true, text: async () => '{"games":[1,2]}' });
  const c = await r.get(DAY);
  assert.equal(r.upstream.calls.length, 2);
  assert.equal(c.body, '{"games":[1,2]}');
  assert.match(r.upstream.calls[0], /\/scoreboard\/basketball-men\/d1\/2027\/03\/18$/);
});

for (const kind of Object.keys(trouble)) {
  test('proposed ncaa.js: upstream trouble (' + kind + ') after a good answer: the last good answer is served, and the upstream is asked once per 30 seconds, not once per phone', async () => {
    const r = relay(RELAY);
    const good = await r.get(DAY);
    r.clock.t += 31000;
    r.upstream.answer = trouble[kind];
    for (let i = 0; i < 40; i++) {
      const s = await r.get(DAY);
      assert.equal(s.code, 200);
      assert.equal(s.body, good.body);
      assert.equal(s.headers['X-Cache'], 'stale');
      r.clock.t += 500; // 40 phones over 20 seconds
    }
    assert.equal(r.upstream.calls.length, 2, 'one good call, one call into the trouble');
    r.clock.t += 31000;
    await r.get(DAY);
    assert.equal(r.upstream.calls.length, 3, 'asked again after 30 seconds');
  });
}

test('proposed ncaa.js: an answer older than 10 minutes is not served; the relay then answers what it answers today', async () => {
  const r = relay(RELAY);
  await r.get(DAY);
  r.clock.t += 10 * 60 * 1000 + 1000;
  r.upstream.answer = trouble[429];
  const a = await r.get(DAY);
  assert.equal(a.code, 502);
  assert.equal(JSON.parse(a.body).error, 'upstream 429');
  r.upstream.answer = trouble[404];
  const b = await r.get(DAY);
  assert.equal(b.code, 200);
  assert.deepEqual(JSON.parse(b.body), { games: [], upstreamStatus: 404 });
  r.upstream.answer = trouble.thrown;
  const c = await r.get(DAY);
  assert.equal(c.code, 502);
});

test('proposed ncaa.js: with nothing kept, a 404 is the empty day (or the empty bracket) as before, and it is not kept', async () => {
  const r = relay(RELAY);
  r.upstream.answer = trouble[404];
  const a = await r.get(DAY);
  assert.deepEqual(JSON.parse(a.body), { games: [], upstreamStatus: 404 });
  const b = await r.get('/brackets/basketball-men/d1/2027');
  assert.deepEqual(JSON.parse(b.body), { championships: [], upstreamStatus: 404 });
  await r.get(DAY);
  assert.equal(r.upstream.calls.length, 3, 'an empty answer is asked for again');
});

test('proposed ncaa.js: memory is bounded: 64 routes are kept, the one asked for longest ago is dropped', async () => {
  const r = relay(RELAY);
  const day = i => '/scoreboard/basketball-men/d1/2027/' + String(1 + Math.floor(i / 28)).padStart(2, '0') + '/' + String(1 + i % 28).padStart(2, '0');
  for (let i = 0; i < 65; i++) await r.get(day(i));
  assert.equal(r.upstream.calls.length, 65);
  assert.equal((await r.get(day(64))).headers['X-Cache'], 'hit');
  assert.equal((await r.get(day(1))).headers['X-Cache'], 'hit');
  assert.equal(r.upstream.calls.length, 65);
  await r.get(day(0)); // the first route was dropped when the 65th came in
  assert.equal(r.upstream.calls.length, 66);
});

test('proposed ncaa.js: other methods and other routes are refused without a call upstream, as before', async () => {
  const r = relay(RELAY);
  assert.equal((await r.get(DAY, 'POST')).code, 405);
  assert.equal((await r.get('/stats/basketball-men/d1')).code, 404);
  assert.equal(r.upstream.calls.length, 0);
});

test('proposed ncaa.js: the 10 minute limit can be passed by up to 30 seconds (the answer served last before it is repeated from memory)', async () => {
  const r = relay(RELAY);
  const good = await r.get(DAY);
  r.clock.t += 9 * 60 * 1000 + 50 * 1000; // 9:50 after the good answer
  r.upstream.answer = trouble[429];
  assert.equal((await r.get(DAY)).body, good.body);
  r.clock.t += 20 * 1000; // 10:10: older than the limit, still inside the 30 seconds of the last check
  const late = await r.get(DAY);
  assert.equal(late.code, 200);
  assert.equal(late.headers['X-Cache'], 'stale');
  r.clock.t += 11 * 1000; // 10:21: the upstream is asked again and the old answer is not served any more
  assert.equal((await r.get(DAY)).code, 502);
  assert.equal(r.upstream.calls.length, 3);
});

/* Both halves together: no phone has read a document of the poller yet (it has only run in the off-season, when it
 * writes nothing). The document the proposed poller writes from a recorded payload is handed to the app the way the
 * listener hands it over: the app takes it and shows the games its own parser makes of the same payload. */
test('proposed scoreboard.js + the app: the document the poller writes is one the app reads, with the same games', async () => {
  const payload = fixture('ncaa-scoreboard-selection-sunday.json');
  const r = await runPoller(POLLER, { answer: status(200, payload) });
  const doc = Object.assign({}, r.sets[0].doc, { fetchedAt: { toMillis: () => Date.now() - 5000 } }); // Firestore hands the app a Timestamp
  const app = createApp();
  assert.equal(app.scoreboardIsFresh(doc), true);
  assert.equal(app.applyCachedScoreboard(doc, false), true);
  const shown = JSON.parse(JSON.stringify(app.eval('liveScores')));
  assert.deepEqual(shown, JSON.parse(JSON.stringify(app.ncaa.parseScoreboard(payload))));
  assert.equal(shown.length, 5);
  assert.deepEqual(shown.filter(g => g.tournament).map(g => g.id), [FIRST_FOUR_ID]);
  let fetches = 0;
  app.fetch = async () => { fetches++; return { ok: true, json: async () => ({ games: [] }) }; };
  await app.refreshLiveScores();
  assert.equal(fetches, 0, 'with a current document the phone does not ask the relay');
});
