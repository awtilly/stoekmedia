const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* _pendingLocalEdits decides, for one room update, what this phone keeps on its screen on top of the update. A
 * line-by-line check (change one operator or one number, see whether any test notices) left five changes unnoticed
 * in the part that keeps a save still on its way, the Reset Draft tie and the roster merge. These tests set the
 * sync's state by hand and call the function directly. */
const run = code => vm.runInThisContext(code);
const plain = v => JSON.parse(JSON.stringify(v));
const empty = () => ({ South: [null, null, null], ff: [null] });
/** A phone that has just been shown the room: nothing waiting, nothing on its way. */
const shownRoom = (extra) => {
  const app = createApp();
  run('_firestoreWriteTimer = null; _inFlight = {}; _pendingBase = {}; _resendKeys = {}; _recentSent = []; _serverSeen = null; _scoreChecks = 0; _bracketGivenUp = false; _lastSnapshotPlayerIds = null; _rosterInFlight = {}; _rosterGone = {};');
  run('S.ub = true; S.games = []; S.bracket = ' + JSON.stringify(empty()) + '; ' + (extra || '') + ' _syncedShared = JSON.parse(_sharedJson());');
  return app;
};
const at = { s: 101, n: 0 };
/** A save on its way, read from the room of time 100 and not confirmed yet. */
const flying = (key, value, carried) => run('_inFlight[' + JSON.stringify(key) + '] = ' + JSON.stringify({ v: JSON.stringify(value), no: 1, sent: true, held: false, acked: false, sawPre: false, carried: !!carried, pre: 'P', preAt: { s: 100, n: 0 } }) + ';');

test('a save still on its way is kept over an update only when it was carried over from the last visit and this is the visit\'s first update', () => {
  const update = { ub: false, bracket: empty() };
  let app = shownRoom();
  flying('ub', true, false);
  assert.equal(app._pendingLocalEdits(update, null, null, at), null, 'a save of this visit, the update\'s value new to this phone: the update wins');
  assert.equal(run('"ub" in _inFlight'), false);

  app = shownRoom();
  flying('ub', true, true);
  assert.deepEqual(plain(app._pendingLocalEdits(update, null, null, at)), { ub: true }, 'carried over, first update of the visit: the save\'s value stays');
  assert.equal(run('_inFlight.ub.held'), true);

  app = shownRoom();
  flying('ub', true, true);
  assert.equal(app._pendingLocalEdits(update, null, JSON.stringify({ ub: true }), at), null, 'carried over, but an update was shown before this one: the update wins');
  assert.equal(run('"ub" in _inFlight'), false);
  run('_inFlight = {};');
});

test('a carried bracket save that is ahead of the screen shows the save\'s bracket and games list, and no other key\'s saved value', () => {
  const app = shownRoom();
  const saved = { South: ['x', null, null], ff: [null] };
  flying('bracket', saved, true);
  flying('games', [{ id: 'South_0', wid: 'x' }], true);
  flying('ub', false, true); // the screen shows true since: that save's value is no longer what this phone shows
  const update = { ub: true, games: [{ id: 'South_1', wid: 'r' }], bracket: { South: [null, 'r', null], ff: [null] } }; // (no teams: the games list is not rebuilt)
  const kept = plain(app._pendingLocalEdits(update, null, null, at));
  assert.deepEqual(kept, { bracket: saved, games: [{ id: 'South_0', wid: 'x' }] });
  assert.equal(run('"ub" in _inFlight'), false, 'the setting follows the update');
  run('_inFlight = {};');
});

test('a Reset Draft not sent yet stays over a running draft of the same draft number, also in a room that has no draft number yet', () => {
  const app = shownRoom('S.ds = { started: true, cp: 3 };');
  run('S.ds = { started: false, cp: 0 }; _firestoreWriteTimer = 1;');
  try {
    const update = { ub: true, games: [], bracket: empty(), ds: { started: true, cp: 2 }, players: plain(run('S.players')) };
    const kept = plain(app._pendingLocalEdits(update, null, null, at));
    assert.deepEqual(kept.ds, { started: false, cp: 0, epoch: 1 }, 'the reset is kept, one draft number above the room');
    assert.deepEqual(plain(run('S.ds')), { started: false, cp: 0, epoch: 1 });
  } finally { run('_firestoreWriteTimer = null;'); }
});

test('a player removed here earlier is not brought back by an update while another removal of this phone is still open', () => {
  const p = id => ({ id, name: id.toUpperCase(), teamIds: [] });
  const app = shownRoom('S.ds = { started: false, cp: 0 }; S.players = ' + JSON.stringify([p('a'), p('b')]) + ';');
  // b was removed on this screen and the save is waiting; c was removed in a save that has ended, and updates still show c
  run('S.players = ' + JSON.stringify([p('a')]) + '; _lastSnapshotPlayerIds = ["a", "b"]; _rosterGone = { c: 3 }; _firestoreWriteTimer = 1;');
  try {
    const update = { ub: true, games: [], bracket: empty(), ds: { started: false, cp: 0 }, players: [p('a'), p('b'), p('c')] };
    const kept = plain(app._pendingLocalEdits(update, null, null, at));
    assert.deepEqual(kept.players.map(x => x.id), ['a']);
  } finally { run('_firestoreWriteTimer = null; _rosterGone = {}; _lastSnapshotPlayerIds = null;'); }
});
