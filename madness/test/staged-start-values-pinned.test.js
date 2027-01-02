const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp } = require('./_harness');

/*
 * The same check as start-values-pinned.test.js, for the marks that fixes still waiting to be merged add: what each
 * starts with when the app loads, read once right after loading and before anything runs. Other test files set
 * these marks themselves in their headers, so a wrong starting value passed all of them.
 * The fixes arrive in any order, so a mark the loaded code does not have yet is skipped, not failed; the line
 * printed with the result says how many were there.
 */
createApp();
const EXPECTED = [
  ['20-live.js', 'liveScores', '[]'],
  ['20-live.js', '_emptyDayUnconfirmed', 'null'],
  ['20-live.js', '_emptyDayCheckedAt', '0'],
  ['20-live.js', '_catchUpDone', 'null'],
  ['20-live.js', '_catchUpBusy', 'false'],
  ['20-live.js', '_catchUpRelayAt', '0'],
  ['20-live.js', '_feederWalkDone', 'null'],
  ['20-live.js', '_feederWalkBusy', 'false'],
  ['20-live.js', '_feederWalkAt', '0'],
  ['20-live.js', '_openWalkDone', 'null'],
  ['20-live.js', '_openWalkBusy', 'false'],
  ['20-live.js', '_openWalkAt', '0'],
  ['20-live.js', '_wakeLockReq', '0'],
  ['50-auth.js', '_adminAskInFlight', 'false'],
  ['50-auth.js', '_myIdFallback', '{}'],
  ['50-auth.js', '_joinInFlight', 'false'],
  ['60-rooms.js', '_lastSnapshotPlayerIds', 'null'],
  ['60-rooms.js', '_syncedShared', 'null'],
  ['60-rooms.js', '_serverSeen', 'null'],
  ['60-rooms.js', '_recentSent', '[]'],
  ['60-rooms.js', '_snapshotSeq', '0'],
  ['60-rooms.js', '_writeSeq', '0'],
  ['60-rooms.js', '_keyWriteNo', '{}'],
  ['60-rooms.js', '_writeNoRoom', 'null'],
  ['60-rooms.js', '_inFlight', '{}'],
  ['60-rooms.js', '_rosterInFlight', '{}'],
  ['60-rooms.js', '_rosterGone', '{}'],
  ['60-rooms.js', '_rosterAcked', '{}'],
  ['60-rooms.js', '_rosterRemovedNo', '{}'],
  ['60-rooms.js', '_rosterRemoving', '{}'],
  ['60-rooms.js', '_knownAtExit', '{}'],
  ['60-rooms.js', '_visitSaves', '{}'],
  ['60-rooms.js', '_savesRunning', '{}'],
  ['60-rooms.js', '_saveSends', '{}'],
  ['60-rooms.js', '_saveBuilt', '{}'],
  ['60-rooms.js', '_handedOver', '{}'],
  ['60-rooms.js', '_knownEver', '[]'],
  ['60-rooms.js', '_pendingBase', '{}'],
  ['60-rooms.js', '_echoWriteNo', '0'],
  ['60-rooms.js', '_saveWrote', '{}'],
  ['60-rooms.js', '_landedSeen', '{}'],
  ['60-rooms.js', '_refusedAdds', '{}'],
  ['60-rooms.js', '_addLanded', '{}'],
  ['60-rooms.js', '_lastRoomDoc', 'null'],
  ['60-rooms.js', '_scoreChecks', '0'],
  ['60-rooms.js', '_bracketGivenUp', 'false'],
  ['60-rooms.js', '_roomShowOwed', 'false'],
  ['60-rooms.js', '_syncBase', 'null'],
  ['60-rooms.js', '_queuedPlainWrites', '{}'],
  ['60-rooms.js', '_writeRetries', '0'],
  ['60-rooms.js', '_resendKeys', '{}'],
  ['60-rooms.js', '_bracketByHand', '0'],
  ['60-rooms.js', '_handTaps', '0'],
  ['60-rooms.js', '_writeTimerRoom', 'null'],
  ['60-rooms.js', '_createInFlight', 'false'],
  ['60-rooms.js', '_typedRoomCode', 'null'],
  ['60-rooms.js', '_newlyListedRoom', 'null'],
  ['70-logic.js', '_autoResolveFetching', 'false'],
  ['70-logic.js', '_autoResolveRoom', 'null'],
  ['70-logic.js', '_playInRecheck', 'null'],
  ['70-logic.js', '_longPressSwallowClick', 'false']
];
const START = EXPECTED.map(([, name]) => vm.runInThisContext('typeof ' + name + ' === "undefined" ? "(not defined)" : JSON.stringify(' + name + ')'));

test('marks added by fixes still waiting start out as written: nothing busy, nothing pending, lists empty', (t) => {
  let there = 0;
  EXPECTED.forEach(([file, name, value], i) => {
    if (START[i] === '(not defined)') return;
    there++;
    assert.equal(START[i], value, file + ': ' + name);
  });
  t.diagnostic(there + ' of ' + EXPECTED.length + ' marks are in this build');
});
