const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Found by changing mergeSharedState (js/70-logic.js) one operator or one number at a time and running the whole
 * suite: each change named below left every test green. No app code changes with this file. */
const P = (id, teamIds) => ({ id, name: id, teamIds });
const ds = (epoch, cp) => ({ epoch, cp, order: [], started: true, complete: false });

test('a local copy without a draft state comes back as it is', () => {
  const app = createApp();
  const local = { ub: true, players: [P('a', ['t1'])] };
  const out = app.mergeSharedState(local, { ds: ds(1, 3), players: [P('a', ['t9'])] });
  assert.deepEqual(out, local);
});

test('same draft, both at the first pick: this phone\'s draft state is kept', () => {
  const app = createApp();
  const mine = Object.assign(ds(2, 0), { order: ['a', 'b'] });
  const out = app.mergeSharedState({ ds: mine, players: [P('a', [])] }, { ds: Object.assign(ds(2, 0), { order: ['b', 'a'] }), players: [P('a', [])] });
  assert.deepEqual(out.ds.order, ['a', 'b']);
});

test('the room\'s draft is further along: a player here whom the room does not list keeps their teams', () => {
  const app = createApp();
  const out = app.mergeSharedState(
    { ds: ds(1, 1), players: [P('a', ['t1']), P('new', ['t7'])] },
    { ds: ds(1, 2), players: [P('a', ['t1', 't2'])] });
  assert.equal(out.ds.cp, 2, 'the room\'s draft state wins');
  assert.deepEqual(out.players.find(p => p.id === 'a').teamIds, ['t1', 't2'], 'rosters come from the room');
  assert.deepEqual(out.players.find(p => p.id === 'new').teamIds, ['t7'], 'the player the room does not have is not emptied');
});
