const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A bracket save is on its way AND a newer final waits for its own save when another phone's update arrives: the
 * screen's winners are laid over the update's ("the hold"). A line-by-line check found five one-character changes
 * around that rule unnoticed. These tests set the sync's state by hand and call _pendingLocalEdits directly. */
const run = code => vm.runInThisContext(code);
const B = (a, b, c) => ({ South: [a || null, b || null, c || null], ff: [null] });
/** Save 1 (winner x) is on its way; the screen has `screen` and a save waiting; the room was last seen empty. */
const saveOnItsWay = (screen, f) => {
  const app = createApp();
  run('_pendingBase = {}; _resendKeys = {}; _recentSent = []; _serverSeen = null; _scoreChecks = 0; _bracketGivenUp = false; _bracketByHand = 0; _lastSnapshotPlayerIds = null;');
  run('S.ub = true; S.bracket = ' + JSON.stringify(B('x')) + '; _syncedShared = JSON.parse(_sharedJson()); S.bracket = ' + JSON.stringify(screen) + ';');
  const rec = f === null ? null : Object.assign({ v: JSON.stringify(B('x')), no: 1, sent: false, held: false, acked: false, plain: true }, f);
  run('_inFlight = ' + (rec ? '{ bracket: ' + JSON.stringify(rec) + ' }' : '{}') + '; _firestoreWriteTimer = 1;');
  return app;
};
const seen = JSON.stringify({ bracket: B() });
const at = { s: 101, n: 0 };
const plain = v => JSON.parse(JSON.stringify(v));
const call = (app, remoteBracket) => { try { return app._pendingLocalEdits({ ub: true, bracket: remoteBracket }, null, seen, at); } finally { run('_firestoreWriteTimer = null;'); } };

test('the hold: this phone\'s winners on their way and waiting stay, the update\'s winner is added', () => {
  const app = saveOnItsWay(B('x', 'y'), {});
  assert.deepEqual(plain(call(app, B(null, null, 'r'))), { bracket: B('x', 'y', 'r') });
  assert.equal(run('_inFlight.bracket.held'), true, 'the save on its way is marked as held on the screen');
  assert.equal(run('_pendingBase.bracket'), JSON.stringify(B('x')));
});

test('the same once the server has confirmed the save on its way: its winner is still not in this update', () => {
  const app = saveOnItsWay(B('x', 'y'), { acked: true });
  assert.deepEqual(plain(call(app, B(null, null, 'r'))), { bracket: B('x', 'y', 'r') });
  assert.equal(run('_inFlight.bracket.held'), true);
});

test('no hold when the update already has every winner of this phone: the update is shown as it is', () => {
  const app = saveOnItsWay(B('x', 'y'), {});
  assert.equal(call(app, B('x', 'y')), null);
  assert.equal(run('"bracket" in _inFlight'), false);
});

test('no hold when the screen no longer shows the winner on its way (a correction made since): the update wins', () => {
  const app = saveOnItsWay(B(null, 'y'), {});
  assert.equal(call(app, B(null, null, 'r')), null);
  assert.equal(run('"bracket" in _inFlight'), false);
});

test('a correction waiting with no save on its way: an update unknown to this phone wins, without an error', () => {
  const app = saveOnItsWay(B('z'), null);
  assert.equal(call(app, B(null, null, 'r')), null);
});
