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
  'index.js': { old: 1, add: 9 }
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
    // and in the same order: what both have reads the same
    assert.deepEqual(live.filter(l => !onlyLive.includes(l)), prop.filter(l => !onlyProp.includes(l)));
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
