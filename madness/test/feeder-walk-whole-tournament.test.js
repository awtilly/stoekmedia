const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/*
 * The walk for a final that waits on a missed earlier game went ten days back. On the morning after the title game
 * that reaches Elite Eight Saturday: a Sweet 16 game nobody saw (twelve days back) left two regional finals, a
 * semifinal and the title game waiting for good. Seen with the real page and the recorded 2026 feed: the app opened
 * on the mornings of 03/28, 04/04 and 04/07 only ended with 30 of 63 winners; with the longer walk, 63 of 63.
 * The walk itself is covered in catchup-waiting-feeders.test.js; here only the reach is pinned.
 */
const src = fs.readFileSync(path.join(__dirname, '..', 'js', '20-live.js'), 'utf8');
const days = Number((src.match(/const FEEDER_MAX_DAYS = (\d+);/) || [])[1]);
const utc = (y, m, d) => Date.UTC(y, m - 1, d);
const back = (from, to) => Math.round((from - to) / 86400000);

test('the walk reaches from the morning after the title game back to the first-round Thursday', () => {
  // first-round Thursday and the day after the title game, 2024 to 2027
  const seasons = [[utc(2024, 3, 21), utc(2024, 4, 9)], [utc(2025, 3, 20), utc(2025, 4, 8)], [utc(2026, 3, 19), utc(2026, 4, 7)], [utc(2027, 3, 18), utc(2027, 4, 6)]];
  for (const [first, after] of seasons) assert.ok(days >= back(after, first), 'needs ' + back(after, first) + ' days, has ' + days);
});

test('it is still bounded', () => {
  assert.ok(days <= 31);
});
