const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp } = require('./_harness');

/*
 * What the app's own marks start with when it loads. Nearly every other test file sets these marks itself before it
 * starts (a reset line in its header), so a wrong starting value went unnoticed by all of them: a "busy" mark
 * starting as true, for one, would switch its feature off for real users with every test still passing.
 * Read here once, right after loading and before anything runs. Each test file is its own process.
 */
createApp();
const EXPECTED = [
  ['20-live.js', 'liveRefreshTimer', null],
  ['20-live.js', 'liveLastRefresh', 0],
  ['20-live.js', 'liveLastError', false],
  ['20-live.js', '_scoreboardUnsub', null],
  ['20-live.js', '_scoreboardFresh', false],
  ['20-live.js', '_scoreboardSeenAt', 0],
  ['20-live.js', '_scoreboardDate', null],
  ['20-live.js', '_liveFallbackTimer', null],
  ['20-live.js', '_liveScoresDay', null],
  ['20-live.js', 'wakeLock', null],
  ['20-live.js', '_liveHiddenAt', 0],
  ['50-auth.js', '_awaitingRoom', false],
  ['50-auth.js', '_joinScreenKey', null],
  ['60-rooms.js', '_isRemoteUpdate', false],
  ['60-rooms.js', '_firestoreWriteTimer', null],
  ['60-rooms.js', '_lastSyncedState', null],
  ['60-rooms.js', '_sharedAtSync', null],
  ['60-rooms.js', '_droppedDuringPick', null],
  ['70-logic.js', '_lastAutoResolve', 0],
  ['70-logic.js', '_longPressTimer', null],
  ['70-logic.js', '_longPressTriggered', false]
];
const START = EXPECTED.map(([, name]) => vm.runInThisContext('typeof ' + name + ' === "undefined" ? "(not defined)" : ' + name));

test('the app\'s marks start out as written: nothing busy, nothing pending, no timers', () => {
  EXPECTED.forEach(([file, name, value], i) => assert.equal(START[i], value, file + ': ' + name));
});

// The test harness sets these two marks itself each time it loads the app (so that test files do not depend on each
// other), which means reading them after loading shows the harness's value, not the app's. Their starting values
// are read from the app's own text instead.
test('the admin marks start out as written: locked, no wrong PIN counted', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'js', '50-auth.js'), 'utf8');
  assert.deepEqual(src.match(/^let adminUnlocked = [^;]*;/mg), ['let adminUnlocked = false;']);
  assert.deepEqual(src.match(/^let _pinFailCount = [^;]*;/mg), ['let _pinFailCount = 0;']);
});
