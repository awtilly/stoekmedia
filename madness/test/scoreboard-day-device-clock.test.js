const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* scoreboardDay() falls back to the device clock when the browser has no time-zone data. Found by changing
 * js/20-live.js one operator at a time: every change to those two fallback lines left the whole suite green,
 * so the fallback was not tested at all. No app code changes with this file. */

test('scoreboardDay: without time-zone data it uses the device clock, and the day still turns over at 4 in the morning', () => {
  const app = createApp();
  const RealDTF = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function () { throw new RangeError('no time-zone data'); };
  try {
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 12, 0, 0)), '20270305', 'midday: the device date as YYYYMMDD');
    assert.equal(app.scoreboardDay(new Date(2027, 2, 5, 3, 0, 0)), '20270304', '3 in the morning still belongs to the evening before');
    assert.equal(app.scoreboardDay(new Date(2027, 10, 9, 4, 0, 0)), '20271109', '4 o\'clock sharp is the new day; month and day keep two digits');
  } finally {
    Intl.DateTimeFormat = RealDTF;
  }
});
