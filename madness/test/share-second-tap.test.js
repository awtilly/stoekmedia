const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Share opens the system's share sheet. A second tap while it was coming up asked for a second sheet, which is
 * refused; the refusal was taken for "sharing does not work here": the text went to the clipboard (over whatever
 * was there) and "copied!" popped up behind the sheet. A second tap within a second is now ignored. */
let pagesLoaded = false;
function shareApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_shareAt = 0;');
  app.roomId = 'POOL';
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }, { id: 'b', name: 'Bob', teamIds: [] }];
  const seen = { sheets: 0, refused: 0, clipboard: [], toasts: [] };
  app.showToast = m => seen.toasts.push(m);
  let open = false;
  // the sheet: stays open; a second call meanwhile is refused, as browsers do
  const share = () => {
    if (open) { seen.refused++; const e = new Error('An earlier share has not yet completed.'); e.name = 'InvalidStateError'; return Promise.reject(e); }
    open = true; seen.sheets++; return new Promise(() => {});
  };
  const nav = { share, canShare: () => true, clipboard: { writeText: async t => { seen.clipboard.push(t); } } };
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  return { app, seen, nav };
}
const tick = () => new Promise(r => setImmediate(r));
function withClock(fn) {
  const real = Date.now; let now = 1e12;
  Date.now = () => now;
  return Promise.resolve(fn(ms => { now += ms; })).finally(() => { Date.now = real; });
}

test('a double tap on Share (Standings) opens one sheet and leaves the clipboard alone', () => withClock(async advance => {
  const { app, seen } = shareApp();
  app.shareLeaderboard(); await tick();
  advance(150);
  await app.shareLeaderboard(); await tick();
  assert.equal(seen.sheets, 1);
  assert.equal(seen.refused, 0, 'no second sheet was asked for');
  assert.deepEqual(seen.clipboard, []);
  assert.deepEqual(seen.toasts, [], 'no "copied!" behind the sheet');
}));

test('a double tap on the room badge opens one sheet and leaves the clipboard alone', () => withClock(async advance => {
  const { app, seen } = shareApp();
  app.shareRoomLink(); await tick();
  advance(150);
  await app.shareRoomLink(); await tick();
  assert.equal(seen.sheets, 1);
  assert.deepEqual(seen.clipboard, []);
  assert.deepEqual(seen.toasts, []);
}));

test('Share and then the room badge in the same moment: still one sheet', () => withClock(async advance => {
  const { app, seen } = shareApp();
  app.shareLeaderboard(); await tick();
  advance(300);
  await app.shareRoomLink(); await tick();
  assert.equal(seen.sheets, 1);
  assert.deepEqual(seen.toasts, []);
}));

test('a tap a second later is a new share', () => withClock(async advance => {
  const { app, seen } = shareApp();
  assert.equal(app.shareTappedAgain(), false);
  advance(999);
  assert.equal(app.shareTappedAgain(), true);
  advance(app.eval('SHARE_TAP_GUARD_MS'));
  assert.equal(app.shareTappedAgain(), false, 'not stuck: the guard is time, not a flag waiting for an answer');
}));

test('where sharing really is not there, one tap still copies and says so', () => withClock(async () => {
  const { app, seen, nav } = shareApp();
  delete nav.share;
  await app.shareLeaderboard();
  assert.equal(seen.clipboard.length, 1);
  assert.deepEqual(seen.toasts, ['Leaderboard copied!']);
}));
