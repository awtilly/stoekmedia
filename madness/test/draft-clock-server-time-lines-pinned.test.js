// noteServerTime() in js/80-pages.js learns how far this phone's clock is from the server's, for the
// draft clock. Four of its lines could be changed without any test noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

let pagesLoaded = false;
function clockApp() {
  const app = createApp({ phase: 'draft' });
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: () => null };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  vm.runInThisContext('_serverOffsetMs = 0; _serverOffsetRoom = null; _serverLastUpdatedAt = null;');
  return app;
}
function snap(updatedAtMs) {
  return { exists: true, metadata: { hasPendingWrites: false, fromCache: false }, data: () => ({ state: '{}', updatedAt: { toMillis: () => updatedAtMs } }) };
}
const offsetMs = () => vm.runInThisContext('_serverOffsetMs');
const setRoom = code => vm.runInThisContext('roomId = ' + JSON.stringify(code));
const T0 = 1800000000000;

function withClock(fn) {
  const realNow = Date.now;
  let now = T0;
  Date.now = () => now;
  try { fn(ms => { now = ms; }); } finally { Date.now = realNow; setRoom(null); }
}

test('the same server update delivered again later does not move the offset', () => withClock(setNow => {
  const app = clockApp();
  setRoom('ROOMA');
  app.noteServerTime(snap(T0 - 60000));
  setNow(T0 + 1000);
  app.noteServerTime(snap(T0 + 3000));
  assert.equal(offsetMs(), 2000);
  setNow(T0 + 9000);
  app.noteServerTime(snap(T0 + 3000));
  assert.equal(offsetMs(), 2000, 'measured once, when the update arrived');
}));

test('after changing rooms the first update of the new room only sets a starting point', () => withClock(setNow => {
  const app = clockApp();
  setRoom('ROOMA');
  app.noteServerTime(snap(T0 - 60000));
  setNow(T0 + 1000);
  app.noteServerTime(snap(T0 + 3000));
  assert.equal(offsetMs(), 2000);
  setRoom('ROOMB');
  setNow(T0 + 120000);
  app.noteServerTime(snap(T0 + 30000)); // room B was last saved a minute and a half ago: says nothing about the clocks
  assert.equal(offsetMs(), 2000);
  setNow(T0 + 121000);
  app.noteServerTime(snap(T0 + 124000));
  assert.equal(offsetMs(), 3000, 'the next update of room B is measured');
}));

test('an offset of exactly five minutes is believed at once, a single reading far beyond it is not', () => withClock(setNow => {
  const app = clockApp();
  setRoom('ROOMA');
  app.noteServerTime(snap(T0 - 60000));
  // (single readings: with madness/pick-clock-far-off-phone a reading over the limit is believed once a second
  // one agrees with it, or when it is close to the difference already believed)
  setNow(T0);
  app.noteServerTime(snap(T0 + 5 * 60 * 1000 + 1));
  assert.equal(offsetMs(), 0, 'one millisecond over, seen once: not believed');
  setNow(T0 + 10);
  app.noteServerTime(snap(T0 + 10 + 5 * 60 * 1000));
  assert.equal(offsetMs(), 5 * 60 * 1000, 'exactly five minutes: believed at once');
  setNow(T0 + 20);
  app.noteServerTime(snap(T0 + 20 + 15 * 60 * 1000));
  assert.equal(offsetMs(), 5 * 60 * 1000, 'fifteen minutes, seen once: kept as it was');
}));

test('no document, or a document without its delivery details, is ignored without an error', () => withClock(() => {
  const app = clockApp();
  setRoom('ROOMA');
  assert.doesNotThrow(() => app.noteServerTime(null));
  assert.doesNotThrow(() => app.noteServerTime(undefined));
  assert.doesNotThrow(() => app.noteServerTime({ exists: true, data: () => ({ updatedAt: { toMillis: () => T0 } }) }));
  assert.equal(offsetMs(), 0);
  assert.equal(vm.runInThisContext('_serverLastUpdatedAt'), null);
}));
