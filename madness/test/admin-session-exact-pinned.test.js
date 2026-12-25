const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./_harness');

/* Two numbers of the admin PIN code that no test held in place: the length of an unlocked session (four hours,
 * adminSessionExpired) to the millisecond, and what the count of wrong PINs starts with (0: the first PIN question
 * of a page comes up at once, a start of 1 would make it wait a second). The test harness sets the count and the
 * unlocked mark itself every time it makes an app (createApp), so their start is read from the file as written. */
const src = fs.readFileSync(path.join(__dirname, '..', 'js', '50-auth.js'), 'utf8');

const FOUR_HOURS = 4 * 3600 * 1000;
const NOW = 1.8e12;
function expiredWith(storedAt) {
  const app = createApp();
  app.roomId = 'RS4';
  app.localStorage.setItem('mm4_admin_RS4', String(storedAt));
  const realNow = Date.now;
  Date.now = () => NOW;
  try { return app.adminSessionExpired(); } finally { Date.now = realNow; }
}

test('the count of wrong admin PINs starts at 0, and a page starts locked', () => {
  assert.deepEqual(src.match(/^let _pinFailCount = [^;]*;/mg), ['let _pinFailCount = 0;']);
  assert.deepEqual(src.match(/^let adminUnlocked = [^;]*;/mg), ['let adminUnlocked = false;']);
});

test('an admin session has not run out up to four hours exactly', () => {
  assert.equal(expiredWith(NOW), false);
  assert.equal(expiredWith(NOW - FOUR_HOURS + 1), false);
  assert.equal(expiredWith(NOW - FOUR_HOURS), false);
});

test('an admin session has run out one millisecond past four hours, and after', () => {
  assert.equal(expiredWith(NOW - FOUR_HOURS - 1), true);
  assert.equal(expiredWith(NOW - FOUR_HOURS - 3600 * 1000), true);
});
