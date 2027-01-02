const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* js/90-boot.js runs on load and needs the whole app, so only startLiveWhenShellAppears() is taken out of it and run
 * against a stand-in page: a document that has, or has not, the app shell (#c), and an observer the test fires. */
const src = fs.readFileSync(path.join(__dirname, '..', 'js', '90-boot.js'), 'utf8');
const m = src.match(/function startLiveWhenShellAppears\(\)\{[\s\S]*?\r?\n\}/);

function page() {
  const sb = {
    shell: false, started: 0, observers: [],
    roomId: 'POOL1', S: { phase: 'live' }, liveRefreshTimer: null,
    document: { body: {}, getElementById: id => (id === 'c' && sb.shell) ? {} : null },
    MutationObserver: class { constructor(cb) { this.cb = cb; this.on = false; sb.observers.push(this); } observe() { this.on = true; } disconnect() { this.on = false; } },
    startLiveRefresh: () => { sb.started++; sb.liveRefreshTimer = 1; }
  };
  vm.createContext(sb);
  vm.runInContext(m[0], sb);
  sb.change = () => { for (const o of sb.observers) if (o.on) o.cb(); };
  return sb;
}

test('startLiveWhenShellAppears was found, and the boot code calls it when the Live tab is asked for without a shell', () => {
  assert.ok(m, 'the function is in js/90-boot.js');
  assert.match(src, /if\(S\.phase === 'live' && document\.getElementById\('c'\)\) startLiveRefresh\(\);\r?\n\s*else if\(S\.phase === 'live'\) startLiveWhenShellAppears\(\);/);
});

test('the score updates start once, when the app shell appears', () => {
  const p = page();
  vm.runInContext('startLiveWhenShellAppears()', p);
  p.change();                       // the join screen or an empty page is drawn: no shell yet
  assert.equal(p.started, 0);
  p.shell = true; p.change();       // the room document arrived and the shell was drawn
  assert.equal(p.started, 1);
  p.liveRefreshTimer = null; p.change(); p.change(); // later redraws: it has stopped watching
  assert.equal(p.started, 1);
  assert.equal(p.observers[0].on, false);
});

test('nothing starts when the person is on another tab by the time the shell appears', () => {
  const p = page();
  vm.runInContext('startLiveWhenShellAppears()', p);
  p.S.phase = 'bracket'; p.shell = true; p.change();
  assert.equal(p.started, 0);
  p.S.phase = 'live'; p.change();   // coming back to Live is navigate()'s business, not this one's
  assert.equal(p.started, 0);
});

test('nothing starts for another pool, or when the updates are already running', () => {
  const p = page();
  vm.runInContext('startLiveWhenShellAppears()', p);
  p.roomId = 'POOL2'; p.shell = true; p.change();
  assert.equal(p.started, 0);
  const q = page();
  vm.runInContext('startLiveWhenShellAppears()', q);
  q.liveRefreshTimer = 7; q.shell = true; q.change();
  assert.equal(q.started, 0);
});

test('a browser without MutationObserver is left as it was', () => {
  const p = page();
  p.MutationObserver = undefined;
  vm.runInContext('startLiveWhenShellAppears()', p);
  p.shell = true;
  assert.equal(p.started, 0);
  assert.equal(p.observers.length, 0);
});
