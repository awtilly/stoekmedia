const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Three small helpers the room sync uses to order a snapshot against the room a save read. A line-by-line check
 * (change one operator or one number, see whether any test notices) found 14 of 44 such changes unnoticed: the
 * helpers were only reached through whole sync scenarios. These tests call them directly. */
const doc = (s, n, exists) => ({ exists: exists !== false, data: () => ({ updatedAt: s == null ? undefined : { seconds: s, nanoseconds: n } }) });

test('_docAt: the commit time of a room document, or null when it carries none', () => {
  const app = createApp();
  assert.deepEqual(app._docAt({ updatedAt: { seconds: 10, nanoseconds: 7 } }), { s: 10, n: 7 });
  assert.deepEqual(app._docAt({ updatedAt: { seconds: 10 } }), { s: 10, n: 0 }, 'no nanoseconds counts as 0');
  assert.deepEqual(app._docAt({ updatedAt: { seconds: 10, nanoseconds: 0 } }), { s: 10, n: 0 });
  assert.equal(app._docAt({ updatedAt: null }), null, 'a write the server has not stamped yet');
  assert.equal(app._docAt({}), null);
  assert.equal(app._docAt(null), null);
});

test('_laterThan: only a strictly later commit time counts', () => {
  const app = createApp();
  const pre = { s: 100, n: 500 };
  assert.equal(app._laterThan(doc(101, 0), pre), true, 'a later second, fewer nanoseconds');
  assert.equal(app._laterThan(doc(100, 501), pre), true, 'the same second, later nanoseconds');
  assert.equal(app._laterThan(doc(100, 500), pre), false, 'the same time is not later');
  assert.equal(app._laterThan(doc(100, 499), pre), false);
  assert.equal(app._laterThan(doc(99, 999), pre), false, 'an earlier second, more nanoseconds');
  assert.equal(app._laterThan(doc(100, 0), { s: 100, n: 0 }), false, 'equal at zero nanoseconds');
});

test('_laterThan: no answer without both times or without a document', () => {
  const app = createApp();
  assert.equal(app._laterThan(doc(101, 0), null), false, 'the save read a room with no commit time');
  assert.equal(app._laterThan(doc(null), { s: 1, n: 0 }), false, 'the snapshot has no commit time');
  assert.equal(app._laterThan(doc(101, 0, false), { s: 1, n: 0 }), false, 'the room is gone');
  assert.equal(app._laterThan(null, { s: 1, n: 0 }), false);
});

test('_bareEndsWait: a snapshot that has the player, or any one after the read room was seen, ends the wait', () => {
  const app = createApp();
  assert.equal(app._bareEndsWait({ pre: 'P', seen: false, bare: 0 }, 'other', true), true, 'it has the player');
  const a = { pre: 'P', seen: false, bare: 0 };
  assert.equal(app._bareEndsWait(a, 'P', false), false, 'the room the save read: wait on');
  assert.equal(a.seen, true);
  assert.equal(a.bare, 0, 'the read room itself is not counted');
  assert.equal(app._bareEndsWait(a, 'other', false), true, 'every snapshot after it is newer than the save');
});

test('_bareEndsWait: before the read room was seen, the third snapshot without the player ends the wait', () => {
  const app = createApp();
  const a = { pre: 'P', seen: false, bare: 0 };
  assert.equal(app._bareEndsWait(a, 'x', false), false);
  assert.equal(app._bareEndsWait(a, 'y', false), false);
  assert.equal(a.seen, false, 'a different room does not count as the read one');
  assert.equal(app._bareEndsWait(a, 'z', false), true);
});
