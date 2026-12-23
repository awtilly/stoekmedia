const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* What entering a room resets, and what it keeps for a save of the last visit to the SAME room that may still be
 * on its way. A check that changes one number or one true / false at a time found that no test noticed a change
 * to seven of these values. They are read directly here, right after connectToRoom(). No app code changes. */
const get = expr => JSON.parse(vm.runInThisContext('JSON.stringify(' + expr + ')'));

/* The phone was in room AAAA: its save number is 7, the player "gone1" was added there and taken off again while
 * the save adding them was running, "gone2" was being answered with a removal, the setting `ub` is carried by a
 * save that is not confirmed and `year` by one that is. */
function leftRoom(players) {
  const app = createApp();
  app.db = { collection: () => ({ doc: id => ({ id, onSnapshot: () => () => {} }) }) };
  app.unsubRoom = null;
  app._roomGeneration = 0;
  app._pickInFlight = false;
  app.roomId = 'AAAA';
  app.S.players = players || [{ id: 'p1', name: 'Ann', teamIds: [] }];
  vm.runInThisContext('_writeNoRoom = "AAAA"; _writeSeq = 7; _rosterInFlight = { gone1: 5 }; _rosterGone = { gone2: 2 }; _rosterRemovedNo = {}; ' +
    '_inFlight = { ub: { v: "true", no: 6, sent: true, held: true, acked: false }, year: { v: "2027", no: 5, sent: true, held: true, acked: true } }; ' +
    '_recentSent = [{ no: 6 }]; _keyWriteNo = { ub: 6 }; _echoWriteNo = 6; _roomShowOwed = true; _writeRetries = 4; _lastSnapshotPlayerIds = null; ' +
    '_rosterAcked = { x: 1 }; _rosterRemoving = { y: 2 }; _pendingBase = { ub: "false" };');
  return app;
}

test('back into the same room: a player added and taken off again in the last visit stays off for the save still on its way', () => {
  const app = leftRoom();
  app.connectToRoom('AAAA');
  assert.deepEqual(get('_rosterRemovedNo'), { gone1: 8, gone2: 8 }, 'left out by every save up to the next one (save number + 1)');
  assert.deepEqual(get('_rosterGone'), { gone1: 3, gone2: 3 }, 'and an update that brings them is answered with the removal, three times at most');
  assert.deepEqual(get('_rosterInFlight'), {});
});

test('back into the same room: a player who is still on the screen is not treated as taken off', () => {
  const app = leftRoom([{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'gone1', name: 'Bo', teamIds: [] }]);
  app.connectToRoom('AAAA');
  assert.deepEqual(get('_rosterRemovedNo'), { gone2: 8 });
  assert.deepEqual(get('_rosterGone'), { gone2: 3 });
});

test('back into the same room: an unconfirmed setting stays in flight as carried and no longer held; a confirmed one is dropped', () => {
  const app = leftRoom();
  app.connectToRoom('AAAA');
  assert.deepEqual(get('_inFlight'), { ub: { v: 'true', no: 6, sent: true, held: false, acked: false, carried: true } });
  assert.deepEqual(get('_keyWriteNo'), { ub: 6 }, 'kept for the same room');
  assert.deepEqual(get('_recentSent'), [{ no: 6 }], 'kept for the same room');
  assert.deepEqual(get('_pendingBase'), {});
});

test('entering any room: the echo wait, the owed redraw, the retry count and the roster marks start from nothing', () => {
  for (const code of ['AAAA', 'BBBB']) {
    const app = leftRoom();
    app.connectToRoom(code);
    assert.equal(get('_echoWriteNo'), 0, code + ': no save\'s echo is waited for');
    assert.equal(get('_roomShowOwed'), false, code + ': no redraw is owed');
    assert.equal(get('_writeRetries'), 0, code + ': the retry count starts again');
    assert.deepEqual(get('_rosterAcked'), {}, code);
    assert.deepEqual(get('_rosterRemoving'), {}, code);
    assert.equal(get('_lastSyncedState'), null, code);
    assert.equal(get('_roomGeneration'), 1, code + ': a new visit');
  }
});

test('into another room: nothing of the room just left is carried over', () => {
  const app = leftRoom();
  app.connectToRoom('BBBB');
  assert.deepEqual(get('_rosterRemovedNo'), {});
  assert.deepEqual(get('_rosterGone'), {});
  assert.deepEqual(get('_inFlight'), {});
  assert.deepEqual(get('_keyWriteNo'), {});
  assert.deepEqual(get('_recentSent'), []);
  assert.equal(get('_writeNoRoom'), 'BBBB');
});
