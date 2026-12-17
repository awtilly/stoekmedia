const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* _plainSharedWrite is the save used without a connection: Firestore queues it and delivers it later. Every older
 * test reaches it through a whole save with a stand-in that answers at once and ignores how it was called. A
 * line-by-line check (change one operator or one number, see whether any test notices) found eleven changes in it
 * unnoticed, among them the option that makes the write MERGE into the room document instead of replacing it.
 * These tests call it directly with a stand-in that answers when the test says so. */
const run = code => vm.runInThisContext(code);
const flush = () => new Promise(r => setImmediate(r));
/** A room document whose write stays "queued" until ok() or fail() is called. */
const queuedRef = id => {
  let ok, fail;
  const answer = new Promise((a, b) => { ok = a; fail = b; });
  const ref = { id, calls: [], set: (data, opts) => { ref.calls.push({ data, opts }); return answer; }, ok: () => ok(), fail: () => fail(new Error('refused')) };
  return ref;
};
const inRoom = id => {
  const app = createApp();
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.roomId = id;
  app._roomGeneration = 1;
  run('_queuedPlainWrites = {}; _inFlight = {}; _lastSnapshotPlayerIds = null; _bracketByHand = 0; _handTaps = 0;');
  return app;
};
const p = id => ({ id, name: id.toUpperCase(), teamIds: [] });

test('the queued write merges into the room document: it never replaces the document', () => {
  const app = inRoom('R1');
  const here = queuedRef('R1'), other = queuedRef('R2');
  app._plainSharedWrite(here, '{"left":"over"}');
  assert.deepEqual(here.calls[0].opts, { merge: true });
  assert.deepEqual(Object.keys(here.calls[0].data).sort(), ['state', 'updatedAt']);
  assert.equal(here.calls[0].data.updatedAt, 'ts');
  assert.equal(here.calls[0].data.state, run('_sharedJson()'), 'in the room on screen: what the screen holds now');
  app._plainSharedWrite(other, '{"left":"over"}');
  assert.deepEqual(other.calls[0].opts, { merge: true });
  assert.equal(other.calls[0].data.state, '{"left":"over"}', 'for a room that has been left: the copy it was given');
});

test('a room counts as having queued writes until the last one of them has been answered, refused ones too', async () => {
  const app = inRoom('R1');
  const first = queuedRef('R1'), second = queuedRef('R1');
  app._plainSharedWrite(first, '{}');
  assert.equal(run('_queuedPlainWrites.R1'), 1);
  app._plainSharedWrite(second, '{}');
  assert.equal(run('_queuedPlainWrites.R1'), 2);
  first.ok(); await flush();
  assert.equal(run('_queuedPlainWrites.R1'), 1, 'one answered, one still queued');
  const warn = console.warn; console.warn = () => {};
  try { second.fail(); await flush(); } finally { console.warn = warn; }
  assert.equal(run('"R1" in _queuedPlainWrites'), false, 'none left: the next save may use a transaction again');
});

test('an answered queued write makes its players known to this visit only', async () => {
  const app = inRoom('R1');
  run('S.players = ' + JSON.stringify([p('a'), p('n')]) + '; _lastSnapshotPlayerIds = ["a"];');
  const sameVisit = queuedRef('R1');
  app._plainSharedWrite(sameVisit, '{}');
  sameVisit.ok(); await flush();
  assert.deepEqual(run('_lastSnapshotPlayerIds'), ['a', 'n'], 'answered during the visit that sent it');

  run('_lastSnapshotPlayerIds = ["a"];');
  const earlierVisit = queuedRef('R1');
  app._plainSharedWrite(earlierVisit, '{}');
  app._roomGeneration = 2; // Home and back into the same room
  earlierVisit.ok(); await flush();
  assert.deepEqual(run('_lastSnapshotPlayerIds'), ['a'], 'answered after Home and back into the same room');

  const otherRoom = queuedRef('R1');
  app._plainSharedWrite(otherRoom, '{}');
  app.roomId = 'R2';
  otherRoom.ok(); await flush();
  assert.deepEqual(run('_lastSnapshotPlayerIds'), ['a'], 'answered while another room is on screen');
  run('_lastSnapshotPlayerIds = null;');
});

test('the games list is rebuilt for the queued write only from a bracket AND a team list', () => {
  let app = inRoom('R1');
  const kept = [{ id: 'kept', round: 1 }];
  run('S.teams = null; S.games = ' + JSON.stringify(kept) + ';');
  let ref = queuedRef('R1');
  app._plainSharedWrite(ref, '{}');
  assert.deepEqual(JSON.parse(ref.calls[0].data.state).games, kept, 'no team list: the list goes out as it is');
  assert.deepEqual(JSON.parse(JSON.stringify(run('S.games'))), kept);

  app = inRoom('R1');
  run('S.bracket = null; S.games = ' + JSON.stringify(kept) + ';');
  ref = queuedRef('R1');
  app._plainSharedWrite(ref, '{}');
  assert.deepEqual(JSON.parse(ref.calls[0].data.state).games, kept, 'no bracket: the list goes out as it is');

  app = inRoom('R1');
  run('S.games = ' + JSON.stringify(kept) + ';');
  ref = queuedRef('R1');
  app._plainSharedWrite(ref, '{}');
  assert.notDeepEqual(JSON.parse(ref.calls[0].data.state).games, kept, 'both there: the list is the one the bracket makes');
  run('_queuedPlainWrites = {};');
});
