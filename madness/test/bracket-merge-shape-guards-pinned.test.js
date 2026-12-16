const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The two helpers that merge bracket winners refuse a bracket of the wrong shape (a region missing, not a list, or a
 * list of another length) in any ONE of the three copies they compare. A line-by-line check found the guards free to
 * be loosened to "wrong in two of them at once": every older test fed them three well-formed copies. */
const good = () => ({ South: [null, 'a', null], ff: [null] });
const cases = [
  ['a region is not a list', b => { b.South = 'x'; }],
  ['a region is shorter', b => { b.South = [null, 'a']; }],
  ['a region is longer', b => { b.South = [null, 'a', null, null]; }]
];

test('_bracketFillsOnto: null when any one of the three copies is missing', () => {
  const app = createApp();
  assert.equal(app._bracketFillsOnto(null, good(), good()), null);
  assert.equal(app._bracketFillsOnto(good(), null, good()), null);
  assert.equal(app._bracketFillsOnto(good(), good(), null), null);
  assert.deepEqual(app._bracketFillsOnto(good(), good(), good()), good(), 'three well-formed copies merge');
});

test('_bracketFillsOnto: null when any one copy has the wrong shape', () => {
  const app = createApp();
  for (const [what, spoil] of cases) {
    for (const which of [0, 1, 2]) {
      const three = [good(), good(), good()];
      spoil(three[which]);
      assert.equal(app._bracketFillsOnto(three[0], three[1], three[2]), null, what + ' in copy ' + which);
    }
  }
});

test('_bracketWithoutUnshown: the base itself when any one copy has the wrong shape', () => {
  const app = createApp();
  for (const [what, spoil] of cases) {
    for (const which of [0, 1, 2]) {
      const three = [good(), good(), good()];
      spoil(three[which]);
      assert.equal(app._bracketWithoutUnshown(three[0], three[1], three[2]), three[0], what + ' in copy ' + which);
    }
  }
  const base = good(), mine = { South: [null, null, null], ff: [null] };
  assert.deepEqual(app._bracketWithoutUnshown(base, mine, good()), { South: [null, null, null], ff: [null] }, 'well-formed: the winner this phone lacks is taken out');
});

test('_bracketHasAll: false for text that is not a bracket', () => {
  const app = createApp();
  assert.equal(app._bracketHasAll(good(), 'not json'), false);
  assert.equal(app._bracketHasAll(good(), JSON.stringify(good())), true);
});
