const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* "Not now" on the notification banner holds for two weeks (js/30-state.js, notifPromptDismissed). The other test
 * file moves the clock by whole days and weeks; this one pins the length itself: fourteen days to the millisecond,
 * and what a stored answer without a usable date counts as. The clock is the test's own. */
const TWO_WEEKS = 14 * 86400 * 1000;
const NOW = 1e12;

function dismissedWith(stored) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const a = src.indexOf('const NOTIF_DISMISS_KEY');
  const b = src.indexOf('function showNotificationPrompt()', a);
  assert.ok(a > 0 && b > a, 'could not locate notifPromptDismissed in 30-state.js');
  class FakeDate extends Date { static now() { return NOW; } }
  const ctx = {
    Date: FakeDate, Number, String,
    localStorage: { getItem: k => (k === 'mm4_notif_dismissed' && stored !== undefined ? String(stored) : null), setItem() {} }
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(a, b), ctx);
  return vm.runInContext('notifPromptDismissed()', ctx);
}

test('"Not now" holds up to the last millisecond of the fourteenth day', () => {
  assert.equal(dismissedWith(NOW), true);
  assert.equal(dismissedWith(NOW - 86400 * 1000), true);
  assert.equal(dismissedWith(NOW - TWO_WEEKS + 1), true);
});

test('"Not now" has run out at fourteen days exactly, and after', () => {
  assert.equal(dismissedWith(NOW - TWO_WEEKS), false);
  assert.equal(dismissedWith(NOW - TWO_WEEKS - 1), false);
  assert.equal(dismissedWith(NOW - TWO_WEEKS - 86400 * 1000), false);
});

test('an answer stored without a usable date counts as run out', () => {
  assert.equal(dismissedWith(undefined), false); // never tapped
  assert.equal(dismissedWith('1'), false);       // stored by an older version
  assert.equal(dismissedWith('0'), false);
  assert.equal(dismissedWith('yes'), false);
  assert.equal(dismissedWith(''), false);
});
