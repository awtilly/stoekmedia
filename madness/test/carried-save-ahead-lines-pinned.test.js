const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A bracket save of the last visit to a room is still on its way (`carried`) and holds a winner the screen of the new
 * visit does not: at the FIRST update of the visit the screen shows that save's bracket. A line-by-line check found
 * the conditions around that rule free to be loosened (seven one-character changes unnoticed): the scenario tests
 * cover the case where it applies, none the cases where it must not. These tests call _pendingLocalEdits directly. */
const run = code => vm.runInThisContext(code);
const empty = () => ({ South: [null, null, null], ff: [null] });
const saved = () => ({ South: ['x', null, null], ff: [null] });
/** The screen is behind a bracket save that is on its way; `f` changes that save's record. */
const behindASave = f => {
  const app = createApp();
  run('_firestoreWriteTimer = null; _pendingBase = {}; _resendKeys = {}; _recentSent = []; _serverSeen = null; _scoreChecks = 0; _bracketGivenUp = false; _lastSnapshotPlayerIds = null;');
  run('S.ub = true; S.bracket = ' + JSON.stringify(empty()) + '; _syncedShared = JSON.parse(_sharedJson());');
  const rec = Object.assign({ v: JSON.stringify(saved()), no: 1, sent: false, held: false, acked: false, carried: true, plain: true }, f);
  run('_inFlight = { bracket: ' + JSON.stringify(rec) + ' };');
  return app;
};
const update = () => ({ ub: true, bracket: empty() });
const known = JSON.stringify({ bracket: empty() }); // the update's bracket is what the room already held
const at = { s: 101, n: 0 };
const plain = v => JSON.parse(JSON.stringify(v));

test('first update of a visit, the carried save is ahead of the screen: the screen shows the save\'s bracket', () => {
  const app = behindASave({});
  assert.deepEqual(plain(app._pendingLocalEdits(update(), null, null, at)), { bracket: saved() });
  assert.equal(run('_inFlight.bracket.held'), true, 'and the save is still waited for');
  assert.equal(run('_pendingBase.bracket'), JSON.stringify(saved()));
});

test('a save of THIS visit that the screen is behind is not shown: the update wins', () => {
  const app = behindASave({ carried: false });
  assert.equal(app._pendingLocalEdits(update(), known, null, at), null);
  assert.equal(run('"bracket" in _inFlight'), false, 'the save is no longer waited for');
});

test('a carried save the server has confirmed is not shown over an update from before it', () => {
  const app = behindASave({ acked: true, sent: true, pre: 'P', preAt: { s: 200, n: 0 } });
  assert.equal(app._pendingLocalEdits(update(), null, null, at), null);
  assert.equal(run('"bracket" in _inFlight'), false);
});

test('only at the first update of the visit: once an update has been shown, the update wins', () => {
  const app = behindASave({});
  assert.equal(app._pendingLocalEdits(update(), known, JSON.stringify({ bracket: empty() }), at), null);
  assert.equal(run('"bracket" in _inFlight'), false);
});
