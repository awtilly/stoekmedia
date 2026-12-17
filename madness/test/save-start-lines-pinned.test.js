const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The first lines of _writeSharedState decide which keys a save carries and which earlier saves of this phone are
 * still remembered (a value in a room update that one of them wrote is this phone's own echo, not another phone's
 * change). A line-by-line check found changes to both unnoticed: no test had the very first save of a visit refused
 * with the screen back at the room's value, and none made more saves than the list of remembered ones holds.
 * These tests call the save directly, without a connection, so each call ends at once in the queued write. */
const run = code => vm.runInThisContext(code);
const offlineRoom = () => {
  const app = createApp();
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
  app.db = { collection: () => ({ doc: id => ({ id, set: async () => {} }) }) };
  app.roomId = 'AAAA';
  app._roomGeneration = 1;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
  run('_firestoreWriteTimer = null; _isRemoteUpdate = false; _lastSyncedState = null; _syncBase = null; _syncedShared = null; _sharedAtSync = null; _queuedPlainWrites = {}; _resendKeys = {}; _lastSnapshotPlayerIds = null;');
  run('_recentSent = []; _writeSeq = 0; _keyWriteNo = {}; _inFlight = {}; _rosterInFlight = {}; _rosterRemoving = {}; _bracketByHand = 0;');
  return app;
};
const save = (app, year) => { run('S.year = ' + year + ';'); app._writeSharedState(); };
const years = () => run('_recentSent.map(x => x.year)');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test('a setting the first save of a visit left unsent goes out with the next save, although the screen reads like the room', () => {
  const app = offlineRoom();
  run('_syncBase = _sharedJson(); _sharedAtSync = _syncBase; _syncedShared = JSON.parse(_syncBase);');
  app._writeSharedState();
  assert.equal(run('_writeSeq'), 0, 'nothing changed, nothing left unsent: no save');
  run('_writeSeq = 1; _resendKeys = { ub: 1 };'); // save number 1 carried the setting and was refused
  app._writeSharedState();
  assert.equal(run('_writeSeq'), 2);
  assert.equal(run('_keyWriteNo.ub'), 2, 'the setting is one of this save\'s keys');
  assert.deepEqual(Object.keys(run('_keyWriteNo')), ['ub'], 'and the only one');
  assert.deepEqual(Object.keys(run('_resendKeys')), [], 'the mark is used up');
});

test('twelve earlier saves are remembered: the thirteenth pushes out the oldest, one at a time', () => {
  const app = offlineRoom();
  for (let y = 2001; y <= 2012; y++) save(app, y);
  assert.deepEqual(years(), range(2001, 2012), 'twelve fit');
  save(app, 2013);
  assert.deepEqual(years(), range(2002, 2013));
  save(app, 2014);
  assert.deepEqual(years(), range(2003, 2014));
});

test('a refused save is forgotten before one that landed, wherever it is in the list', () => {
  const app = offlineRoom();
  for (let y = 2001; y <= 2012; y++) save(app, y);
  run('_refusedSent.add(_recentSent[5]);'); // the save of 2006 was refused
  save(app, 2013);
  assert.deepEqual(years(), [2001, 2002, 2003, 2004, 2005, 2007, 2008, 2009, 2010, 2011, 2012, 2013]);
  save(app, 2014);
  assert.deepEqual(years(), [2002, 2003, 2004, 2005, 2007, 2008, 2009, 2010, 2011, 2012, 2013, 2014], 'none refused left: the oldest goes');
});
