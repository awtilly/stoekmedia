const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { createApp } = require('./_harness');

/* The Scores tab keeps the screen on while it is open. Found by changing js/20-live.js one operator at a time: with
 * the "does this browser have the wake lock?" check turned around, a phone that has it was never asked for it, and
 * the whole suite stayed green. No app code changes with this file. */

function withNavigator(nav, fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  return Promise.resolve().then(fn).finally(() => {
    if (had) Object.defineProperty(globalThis, 'navigator', had); else delete globalThis.navigator;
    vm.runInThisContext('wakeLock = null');
  });
}

test('requestWakeLock: a browser that has the screen wake lock is asked for it, once, for the screen', async () => {
  const app = createApp({ phase: 'live' });
  vm.runInThisContext('wakeLock = null');
  const asked = [];
  const lock = { addEventListener() {}, release() {} };
  await withNavigator({ wakeLock: { request: async (kind) => { asked.push(kind); return lock; } } }, async () => {
    await app.requestWakeLock();
    assert.deepEqual(asked, ['screen']);
    assert.equal(app.eval('wakeLock'), lock, 'the lock is kept so it can be released when the tab is left');
  });
});

test('requestWakeLock: a browser without it is left alone, without an error', async () => {
  const app = createApp({ phase: 'live' });
  await withNavigator({}, async () => {
    await assert.doesNotReject(app.requestWakeLock());
    assert.equal(app.eval('wakeLock'), null);
  });
});
