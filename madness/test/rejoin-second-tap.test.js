const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./_harness');

/* A pool opened from "Your Tournaments" is drawn at once, right where the finger is. The second tap of a double tap
 * on the pool's name landed on that page (a bracket winner set by an unlocked commissioner, a "Draft …?" dialog, a
 * region filter switched). rejoinRoom() now drops taps on the page for the first moment. */
function fakePage() {
  const listeners = [];
  const el = {
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    removeEventListener: (type, fn, capture) => { const i = listeners.findIndex(l => l.type === type && l.fn === fn && l.capture === capture); if (i >= 0) listeners.splice(i, 1); }
  };
  // a tap as the browser hands it down: capture listeners on the page run before the tapped element's own handler
  const tap = () => {
    const e = { stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    for (const l of listeners.slice()) if (l.type === 'click' && l.capture === true) l.fn(e);
    return e;
  };
  return { el, listeners, tap };
}
function withClock(fn) {
  const real = Date.now; let now = 1e12;
  Date.now = () => now;
  try { return fn(ms => { now += ms; }); } finally { Date.now = real; }
}

test('a tap right after a pool was opened from the lobby is dropped', () => {
  const app = createApp();
  const page = fakePage();
  app.document = { getElementById: id => (id === 'app' ? page.el : null), addEventListener() {} };
  withClock(advance => {
    app.guardEntryTaps();
    advance(150); // the second tap of a double tap
    const e = page.tap();
    assert.equal(e.stopped, true, 'it does not reach the slot, row or button drawn under the finger');
    assert.equal(e.prevented, true);
  });
});

test('a tap a moment later goes through, and the guard takes itself away', () => {
  const app = createApp();
  const page = fakePage();
  app.document = { getElementById: id => (id === 'app' ? page.el : null), addEventListener() {} };
  withClock(advance => {
    app.guardEntryTaps();
    advance(app.eval('ENTRY_TAP_GUARD_MS'));
    const e = page.tap();
    assert.equal(e.stopped, false);
    assert.equal(e.prevented, false);
    assert.equal(page.listeners.length, 0, 'nothing is left on the page');
    assert.equal(page.tap().stopped, false);
  });
});

test('the guard is shorter than half a second and longer than a double tap', () => {
  const app = createApp();
  const ms = app.eval('ENTRY_TAP_GUARD_MS');
  assert.ok(ms >= 300 && ms <= 500, String(ms));
});

test('no page to guard (the unit-test harness, a page still loading): nothing happens', () => {
  const app = createApp();
  app.document = { getElementById: () => null, addEventListener() {} };
  app.guardEntryTaps();
  app.document = { getElementById: () => ({}), addEventListener() {} };
  app.guardEntryTaps();
});

test('joining with a typed room code sets the guard before the page is drawn too', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '60-rooms.js'), 'utf8');
  const body = src.slice(src.indexOf('function joinRoom(){'), src.indexOf('function connectToRoom(code){'));
  assert.ok(body.includes('guardEntryTaps();'), 'joinRoom calls it');
  assert.ok(body.indexOf('guardEntryTaps();') < body.indexOf('render();'), 'before render()');
});

test('opening a pool from the lobby sets the guard before the page is drawn', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '60-rooms.js'), 'utf8');
  const body = src.slice(src.indexOf('function rejoinRoom(code){'), src.indexOf('function renderLobby(){'));
  assert.ok(body.includes('guardEntryTaps();'), 'rejoinRoom calls it');
  assert.ok(body.indexOf('guardEntryTaps();') < body.indexOf('render();'), 'before render()');
});

test('"Play Offline Instead" sets the guard before the offline page is drawn', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '60-rooms.js'), 'utf8');
  const from = src.indexOf('function startLocal(){');
  assert.ok(from >= 0);
  const body = src.slice(from, src.indexOf('\n}', from));
  assert.ok(body.includes('guardEntryTaps();'), 'startLocal calls it');
  assert.ok(body.indexOf('guardEntryTaps();') < body.indexOf('render();'), 'before render()');
});
