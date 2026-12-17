const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* _pendingLocalEdits rebuilds the games list from the bracket only when this phone keeps a bracket or a games list
 * on top of a room update. A line-by-line check found that condition free to be loosened to "at every update": no
 * test had an update whose games list differs from the one its bracket makes while this phone keeps something else. */
const run = code => vm.runInThisContext(code);

test('a kept setting alone does not make this phone rewrite the room\'s games list', () => {
  const app = createApp();
  const bracket = { South: Array(15).fill(null), East: Array(15).fill(null), Midwest: Array(15).fill(null), West: Array(15).fill(null), ff: Array(3).fill(null) };
  run('_inFlight = {}; _pendingBase = {}; _recentSent = []; _serverSeen = null; _scoreChecks = 0; _bracketGivenUp = false; _lastSnapshotPlayerIds = null;');
  run('S.ub = true; S.teams = []; S.games = []; S.bracket = ' + JSON.stringify(bracket) + '; _syncedShared = JSON.parse(_sharedJson()); _resendKeys = { ub: 1 }; _firestoreWriteTimer = 1;');
  try {
    // the room's list holds a game its bracket does not make (written by another phone a moment before its bracket)
    const update = { ub: true, teams: [], bracket, games: [{ id: 'South_0', round: 1, t1: 'a', t2: 'b', wid: 'a' }] };
    const kept = app._pendingLocalEdits(update, JSON.stringify({ ub: true }), null, { s: 101, n: 0 });
    assert.deepEqual(JSON.parse(JSON.stringify(kept)), { ub: true });
  } finally { run('_firestoreWriteTimer = null; _resendKeys = {};'); }
});
