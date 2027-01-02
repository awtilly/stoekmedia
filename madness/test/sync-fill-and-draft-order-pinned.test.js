const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Two small helpers of the room sync: "this save carries nothing but winners filled into open bracket slots" and
 * "the room's draft is behind this phone's". A line-by-line check (change one operator or one number, see whether any
 * test notices) found the guards of the first free to be loosened and two defaults of the second free to move: the
 * helpers were only reached through whole sync scenarios with complete data. These tests call them directly. */
const br = () => ({ South: [null, 'a', null], ff: [null] });
const filled = () => ({ South: ['b', 'a', null], ff: [null] });

test('_onlyBracketFills: a save of filled slots only is one, whatever else is missing answers no instead of throwing', () => {
  const app = createApp();
  const f = app._onlyBracketFills;
  assert.equal(f({ bracket: br() }, { bracket: filled() }, ['bracket', 'games']), true, 'the plain case');
  assert.equal(f(null, { bracket: filled() }, ['bracket']), false, 'no base to compare with');
  assert.equal(f({ bracket: br() }, { bracket: filled() }, null), false, 'no list of changed keys');
  assert.equal(f({ bracket: br() }, { bracket: filled() }, []), false, 'a save that changes nothing is not a save of fills');
  assert.equal(f({}, { bracket: filled() }, ['bracket']), false, 'the base has no bracket');
  assert.equal(f({ bracket: br() }, {}, ['bracket']), false, 'the save has no bracket');
});

test('_onlyBracketFills: any other key in the save, or a winner changed, is not a save of fills', () => {
  const app = createApp();
  const f = app._onlyBracketFills;
  assert.equal(f({ bracket: br() }, { bracket: filled() }, ['bracket', 'players']), false);
  assert.equal(f({ bracket: br() }, { bracket: { South: [null, 'c', null], ff: [null] } }, ['bracket']), false, 'a winner changed to another team');
  assert.equal(f({ bracket: br() }, { bracket: { South: [null, null, null], ff: [null] } }, ['bracket']), true, 'a slot merely empty in the save is not a change');
});

test('_roomDraftBehind: a room with no draft number counts as number 0', () => {
  const app = createApp();
  assert.equal(app._roomDraftBehind({ cp: 5 }, { epoch: 1, cp: 0 }), true, 'the room is a draft older than number 1, whatever its pick');
  assert.equal(app._roomDraftBehind({ cp: 5 }, { cp: 5 }), false, 'neither has a number: the same draft at the same pick');
  assert.equal(app._roomDraftBehind({ epoch: 1, cp: 0 }, { cp: 5 }), false, 'the room is the newer draft');
});

test('_roomDraftBehind: a missing pick count is pick 0 on both sides', () => {
  const app = createApp();
  assert.equal(app._roomDraftBehind({ epoch: 2, cp: 0 }, { epoch: 2 }), false, 'both at the first pick');
  assert.equal(app._roomDraftBehind({ epoch: 2 }, { epoch: 2 }), false);
  assert.equal(app._roomDraftBehind({ epoch: 2 }, { epoch: 2, cp: 1 }), true, 'the room has not seen the first pick');
  assert.equal(app._roomDraftBehind({ epoch: 2, cp: 3 }, { epoch: 2, cp: 3 }), false);
  assert.equal(app._roomDraftBehind(null, { epoch: 2 }), false);
  assert.equal(app._roomDraftBehind({ epoch: 2 }, null), false);
});
