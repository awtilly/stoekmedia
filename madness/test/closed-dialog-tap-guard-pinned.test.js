/*
 * The tap guard of a dialog that has just been answered (_dropTapsWhereModalStood in js/40-ui.js), rule by rule.
 *
 * The second tap of a double tap on a dialog button used to press whatever stood under the dialog. For a short
 * time after the answer, a tap at the place where the box stood is dropped. The browser checks do this with real
 * taps; no unit test called the function, so each of its rules (the edges of the box, the length of the guard,
 * what counts as a tap) could be turned around with the unit tests still passing.
 *
 * js/40-ui.js needs a real page, so the function is cut out of the file and run with a stand-in document and a
 * clock of the test's own.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const JS = path.resolve(__dirname, '..', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8').split('\r\n').join('\n');

/* The guard's length and the function, with the page and the clock handed in. */
function load() {
  const src = read('40-ui.js');
  const c = src.indexOf('const MODAL_TAP_GUARD_MS');
  const from = src.indexOf('function _dropTapsWhereModalStood(');
  const to = src.indexOf('\n}\n', from);
  assert.ok(c >= 0 && from > c && to > from, 'the guard and its length are in js/40-ui.js');
  const world = { now: 1000000, listeners: [], removed: [], timers: [] };
  const doc = {
    addEventListener: (type, fn, capture) => { world.listeners.push({ type, fn, capture }); },
    removeEventListener: (type, fn, capture) => {
      world.removed.push({ type, fn, capture });
      const i = world.listeners.findIndex(l => l.type === type && l.fn === fn && l.capture === capture);
      if (i >= 0) world.listeners.splice(i, 1);
    }
  };
  const clock = { now: () => world.now };
  const later = (fn, ms) => { world.timers.push({ fn, ms }); return world.timers.length; };
  const made = new Function('document', 'Date', 'setTimeout',
    src.slice(c, src.indexOf('\n', c)) + '\n' + src.slice(from, to + 2) + '\nreturn { guard: _dropTapsWhereModalStood, ms: MODAL_TAP_GUARD_MS };')(doc, clock, later);
  world.guard = made.guard;
  world.ms = made.ms;
  return world;
}

/* A dialog whose box stood at left 100, top 200, 200 wide and 100 high (unless told otherwise). */
function overlay(rect) {
  const r = rect === undefined ? { left: 100, right: 300, top: 200, bottom: 300, width: 200, height: 100 } : rect;
  return { querySelector: (s) => (s === '.modal-box' && r ? { getBoundingClientRect: () => r } : null) };
}

const page = { closest: () => null }; // something on the page behind the dialog
function tap(x, y, target) {
  const e = { clientX: x, clientY: y, target: target === undefined ? page : target, stopped: false, prevented: false };
  e.stopImmediatePropagation = () => { e.stopped = true; };
  e.preventDefault = () => { e.prevented = true; };
  return e;
}
/* Sends a tap to whatever listens for clicks; true = the tap was dropped. */
function dropped(world, e) {
  world.listeners.slice().forEach(l => { if (l.type === 'click') l.fn(e); });
  assert.strictEqual(e.stopped, e.prevented, 'a dropped tap is stopped AND its default is prevented');
  return e.stopped;
}

test('the guard lasts 350 ms and listens ahead of the page', () => {
  const w = load();
  assert.strictEqual(w.ms, 350);
  const o = overlay();
  w.guard(o);
  assert.strictEqual(o._closing, true);
  assert.strictEqual(w.listeners.length, 1);
  assert.strictEqual(w.listeners[0].type, 'click');
  assert.strictEqual(w.listeners[0].capture, true, 'it must hear the tap before the button under the dialog does');
  assert.strictEqual(w.timers.length, 1);
  assert.strictEqual(w.timers[0].ms, 350);
  w.timers[0].fn();
  assert.strictEqual(w.listeners.length, 0, 'the timer takes the very same listener off again');
  assert.strictEqual(w.removed[0].capture, true);
});

test('a dialog answered twice gets one guard, not two', () => {
  const w = load();
  const o = overlay();
  w.guard(o);
  w.guard(o);
  assert.strictEqual(w.listeners.length, 1);
  assert.strictEqual(w.timers.length, 1);
});

test('a tap where the box stood is dropped, edges included; a tap beside it passes', () => {
  const w = load();
  w.guard(overlay());
  assert.strictEqual(dropped(w, tap(200, 250)), true, 'the middle');
  assert.strictEqual(dropped(w, tap(100, 250)), true, 'the left edge');
  assert.strictEqual(dropped(w, tap(300, 250)), true, 'the right edge');
  assert.strictEqual(dropped(w, tap(200, 200)), true, 'the top edge');
  assert.strictEqual(dropped(w, tap(200, 300)), true, 'the bottom edge');
  assert.strictEqual(dropped(w, tap(99, 250)), false, 'left of the box');
  assert.strictEqual(dropped(w, tap(301, 250)), false, 'right of the box');
  assert.strictEqual(dropped(w, tap(200, 199)), false, 'above the box');
  assert.strictEqual(dropped(w, tap(200, 301)), false, 'below the box (the tab bar of a short dialog)');
  assert.strictEqual(dropped(w, tap(99, 199)), false, 'off both ways');
  assert.strictEqual(dropped(w, tap(301, 301)), false, 'off both ways');
});

test('the guard is counted from the answer: on to the last millisecond, off at 350', () => {
  const w = load();
  w.guard(overlay());
  w.now += 349;
  assert.strictEqual(dropped(w, tap(200, 250)), true, '349 ms after the answer');
  assert.strictEqual(w.listeners.length, 1);
  w.now += 1;
  assert.strictEqual(dropped(w, tap(200, 250)), false, '350 ms after the answer the tap is a new tap');
  assert.strictEqual(w.listeners.length, 0, 'and the listener takes itself off, also when the timer is late');
  assert.strictEqual(w.removed.length, 1);
  assert.strictEqual(w.removed[0].capture, true);
});

test('a click without a place is not a tap and passes; a place on the edge of the screen is a tap', () => {
  const w = load();
  w.guard(overlay({ left: 0, right: 300, top: 0, bottom: 300, width: 300, height: 300 }));
  assert.strictEqual(dropped(w, tap(0, 0)), false, 'Enter on a button, or a click made by code');
  assert.strictEqual(dropped(w, tap(0, 50)), true, 'the left edge of the screen');
  assert.strictEqual(dropped(w, tap(50, 0)), true, 'the top edge of the screen');
  assert.strictEqual(dropped(w, tap(50, 50)), true);
});

test('a tap on a dialog that opened in the meantime passes; any other target is dropped', () => {
  const w = load();
  w.guard(overlay());
  const inNewDialog = { closest: (s) => (s === '.modal-overlay' ? {} : null) };
  assert.strictEqual(dropped(w, tap(200, 250, inNewDialog)), false, 'the new dialog has its own guard');
  assert.strictEqual(dropped(w, tap(200, 250, page)), true);
  let e = tap(200, 250, {});
  assert.doesNotThrow(() => dropped(w, e), 'a target that cannot be asked where it stands');
  assert.strictEqual(e.stopped, true);
  e = tap(200, 250, null);
  assert.doesNotThrow(() => dropped(w, e), 'a tap without a target');
  assert.strictEqual(e.stopped, true);
});

test('a dialog without a box to measure, or with an empty one, sets no guard and gives no error', () => {
  for (const rect of [null, { left: 0, right: 0, top: 0, bottom: 100, width: 0, height: 100 }, { left: 0, right: 100, top: 0, bottom: 0, width: 100, height: 0 }, { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }]) {
    const w = load();
    const o = overlay(rect);
    assert.doesNotThrow(() => w.guard(o));
    assert.strictEqual(o._closing, true);
    assert.strictEqual(w.listeners.length, 0, JSON.stringify(rect));
    assert.strictEqual(w.timers.length, 0, JSON.stringify(rect));
  }
});
