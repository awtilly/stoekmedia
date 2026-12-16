// The tables in js/00-constants.js that the bracket is built on (first-round pairings, which games
// feed which, round names, seeds) and the two "where am I running" checks. A changed number in most
// of them went unnoticed by every other test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(env) {
  const ctx = Object.assign({ navigator: { userAgent: 'x', platform: 'Win32', maxTouchPoints: 0 }, escapeHtml: s => s, crypto: {}, Date, Array, JSON }, env || {});
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', '00-constants.js'), 'utf8'), ctx, { filename: '00-constants.js' });
  return expr => vm.runInContext(expr, ctx);
}
const json = (run, name) => JSON.parse(run('JSON.stringify(' + name + ')'));

test('the first-round pairings are the bracket\'s: 1-16, 8-9, 5-12, 4-13, 6-11, 3-14, 7-10, 2-15', () => {
  const run = load();
  const pairs = json(run, 'R1_SEEDS');
  assert.deepEqual(pairs, [[1, 16], [8, 9], [5, 12], [4, 13], [6, 11], [3, 14], [7, 10], [2, 15]]);
  for (const [a, b] of pairs) assert.equal(a + b, 17);
  assert.deepEqual(pairs.flat().sort((x, y) => x - y), json(run, 'SEEDS'));
});

test('seeds are 1 to 16, regions are the four, rounds are named 1 to 6', () => {
  const run = load();
  assert.deepEqual(json(run, 'SEEDS'), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.deepEqual(json(run, 'REGIONS'), ['South', 'East', 'Midwest', 'West']);
  assert.deepEqual(json(run, 'RN'), { 1: 'Round of 64', 2: 'Round of 32', 3: 'Sweet 16', 4: 'Elite 8', 5: 'Final Four', 6: 'Championship' });
});

test('each later game of a region is fed by the two games before it, every game feeding exactly one', () => {
  const run = load();
  const feeders = json(run, 'FEEDERS');
  assert.deepEqual(feeders, { 8: [0, 1], 9: [2, 3], 10: [4, 5], 11: [6, 7], 12: [8, 9], 13: [10, 11], 14: [12, 13] });
  const fed = Object.values(feeders).flat().sort((x, y) => x - y);
  assert.deepEqual(fed, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], 'games 0 to 13 each feed one game; 14 is the regional final');
  for (const [game, [a, b]] of Object.entries(feeders)) { assert.equal(b, a + 1); assert.ok(b < Number(game)); }
});

test('an iPhone, an iPod and an iPad (also one that calls itself a Mac) count as iOS; a Mac and a touch PC do not', () => {
  const ios = nav => load({ navigator: nav })('isIOSDevice()');
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', platform: 'iPhone', maxTouchPoints: 5 }), true);
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (iPod touch)', platform: 'iPod', maxTouchPoints: 5 }), true);
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 12_0)', platform: 'iPad', maxTouchPoints: 5 }), true);
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true, 'iPadOS 13 and later');
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 2 }), true);
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }), false, 'a Mac');
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 1 }), false);
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', platform: 'Win32', maxTouchPoints: 10 }), false, 'a touch PC');
  assert.equal(ios({ userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv81', maxTouchPoints: 5 }), false);
});

test('the app counts as the iOS app only when Capacitor says it runs natively', () => {
  const native = env => load(env)('isNativeShell');
  assert.equal(native({}), false, 'no window at all');
  assert.equal(native({ window: {} }), false, 'a browser');
  assert.equal(native({ window: { Capacitor: {} } }), false, 'a Capacitor object without the check');
  assert.equal(native({ window: { Capacitor: { isNativePlatform: true } } }), false, 'not a function');
  assert.equal(native({ window: { Capacitor: { isNativePlatform: () => false } } }), false, 'Capacitor on the web');
  assert.equal(native({ window: { Capacitor: { isNativePlatform: () => true } } }), true);
});
