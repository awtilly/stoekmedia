// noteServerTime() in js/80-pages.js: what it remembers about doubtful clock readings belongs to the pool it was
// seen in. Two lines that reset it on opening another pool could be removed without any test noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

const docHandlers = {};
let pagesLoaded = false;
function clockApp() {
  const app = createApp({ phase: 'draft' });
  app.window = { addEventListener() {} };
  app.document = { visibilityState: 'visible', addEventListener(type, fn) { if (!pagesLoaded) docHandlers[type] = fn; }, querySelector() { return null; }, getElementById: () => null };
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

test('the page was hidden in one pool: the first measured update of the pool opened next is not thrown away for it', () => withClock(setNow => {
  const app = clockApp();
  setRoom('POOLA');
  app.noteServerTime(snap(T0 - 3600000));
  app.document.visibilityState = 'hidden';
  docHandlers.visibilitychange();
  app.document.visibilityState = 'visible';
  setRoom('POOLB');
  setNow(T0 + 1000);
  app.noteServerTime(snap(T0 - 7200000));          // pool B as found: the starting point (that is the late one)
  setNow(T0 + 4000);
  app.noteServerTime(snap(T0 + 4000 - 700));       // seen as it happens
  assert.equal(offsetMs(), -700);
}));

test('a far-off reading set aside in one pool does not vouch for one in the pool opened next', () => withClock(setNow => {
  const app = clockApp();
  setRoom('POOLC');
  app.noteServerTime(snap(T0 - 3600000));
  setNow(T0 + 400000);
  app.noteServerTime(snap(T0 + 10000));            // six and a half minutes late: set aside
  assert.equal(offsetMs(), 0);
  setRoom('POOLD');
  setNow(T0 + 401000);
  app.noteServerTime(snap(T0 - 7200000));          // pool D as found
  setNow(T0 + 800000);
  app.noteServerTime(snap(T0 + 410500));           // six and a half minutes late again, in the other pool
  assert.equal(offsetMs(), 0, 'one reading in this pool: still set aside');
}));
