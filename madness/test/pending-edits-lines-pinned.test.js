const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* _pendingLocalEdits decides, for one room update, what this phone keeps on its screen on top of the update. A
 * line-by-line check (change one operator or one number, see whether any test notices) found eight such changes in
 * its first lines unnoticed: the whole-scenario tests reach these lines, but none of them ends differently when
 * one condition flips. These tests set the sync's state by hand and call the function directly. */
const run = code => vm.runInThisContext(code);
const empty = () => ({ South: [null, null, null], ff: [null] });
/** A phone that has just been shown the room: nothing waiting, nothing on its way. */
const shownRoom = () => {
  const app = createApp();
  run('_firestoreWriteTimer = null; _inFlight = {}; _pendingBase = {}; _resendKeys = {}; _recentSent = []; _serverSeen = null; _scoreChecks = 0; _bracketGivenUp = false; _lastSnapshotPlayerIds = null;');
  run('S.ub = true; S.bracket = ' + JSON.stringify(empty()) + '; _syncedShared = JSON.parse(_sharedJson());');
  return app;
};
const at = { s: 101, n: 0 };
const update = bracket => ({ ub: true, bracket });

test('a winner left by a given-up bracket save is not kept as a score check\'s fill, and the mark is used up', () => {
  const app = shownRoom();
  run('S.bracket.South[0] = "x"; _bracketGivenUp = true;');
  assert.equal(app._pendingLocalEdits(update(empty()), null, null, at), null, 'outside a score check the update wins');
  assert.equal(run('_bracketGivenUp'), false, 'the mark holds for one update');
});

test('the same screen during a score check: the winner is a fill and stays on top of the room\'s winners', () => {
  const app = shownRoom();
  run('S.bracket.South[0] = "x"; _bracketGivenUp = true; _scoreChecks = 1;');
  const kept = app._pendingLocalEdits(update({ South: [null, 'r', null], ff: [null] }), null, null, at);
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), { bracket: { South: ['x', 'r', null], ff: [null] } });
  assert.equal(run('_bracketGivenUp'), false);
});

test('the given-up mark stays while a save of this phone is still waiting to go out', () => {
  const app = shownRoom();
  run('_bracketGivenUp = true; _firestoreWriteTimer = 1;');
  try {
    assert.equal(app._pendingLocalEdits(update(empty()), null, null, at), null, 'nothing differs: nothing kept');
    assert.equal(run('_bracketGivenUp'), true);
  } finally { run('_firestoreWriteTimer = null;'); }
});

test('a fill is not kept when the update cannot take it or already has it', () => {
  const app = shownRoom();
  run('S.bracket.South[0] = "x";');
  const short = { South: [null, null], ff: [null] };
  assert.equal(app._pendingLocalEdits(update(short), JSON.stringify({ bracket: short }), null, at), null, 'a bracket of another shape: the update is shown as it is');
  const has = { South: ['x', null, null], ff: [null] };
  assert.equal(app._pendingLocalEdits(update(has), null, null, at), null, 'the room has the winner already');
});

test('a setting the very first save of a visit left unsent is still kept for the next save', () => {
  const app = shownRoom();
  run('_firestoreWriteTimer = 1;');
  try {
    assert.equal(app._pendingLocalEdits(update(empty()), JSON.stringify({ ub: true }), null, at), null, 'nothing left unsent: nothing kept');
    run('_resendKeys = { ub: 1 };'); // save number 1 was refused
    const kept = app._pendingLocalEdits(update(empty()), JSON.stringify({ ub: true }), null, at);
    assert.deepEqual(JSON.parse(JSON.stringify(kept)), { ub: true });
  } finally { run('_firestoreWriteTimer = null;'); }
});

test('a save on its way is over when the update shows its value and the server confirmed it OR this phone saw the room it read', () => {
  const app = shownRoom();
  const flying = (acked, sawPre) => run('_inFlight = { ub: { v: "true", no: 1, sent: true, held: false, acked: ' + acked + ', sawPre: ' + sawPre + ', pre: "P", preAt: { s: 100, n: 0 } } };');
  flying(false, true);
  assert.equal(app._pendingLocalEdits(update(empty()), null, null, at), null);
  assert.equal(run('"ub" in _inFlight'), false, 'seen the room it read, not confirmed yet: its echo');
  flying(true, false);
  app._pendingLocalEdits(update(empty()), null, null, at);
  assert.equal(run('"ub" in _inFlight'), false, 'confirmed, the room it read never shown: its echo');
  flying(false, false);
  app._pendingLocalEdits(update(empty()), null, null, at);
  assert.equal(run('"ub" in _inFlight'), true, 'neither: the same value can be an older save\'s');
  flying(true, true);
  app._pendingLocalEdits(update(empty()), null, null, { s: 99, n: 0 });
  assert.equal(run('"ub" in _inFlight'), true, 'an update from before the room the save read is never its echo');
  run('_inFlight = {};');
});
