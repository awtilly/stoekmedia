// A long press on a bracket winner clears it and redraws the bracket under the finger. The slot that was touched is
// then no longer in the page, so its touchend never reaches the document listener that used to cancel the click, and
// the browser taps the freshly drawn team: the winner that was just cleared was set again. The click that ends a
// touch whose long press fired is now dropped at the document, in the capture phase.
// (Seen with real touch events in Chrome through madness-scripts/f287-lp-ghost-click-probe.js; these tests cover the glue.)
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

function slotEl(lp) {
  const el = { getAttribute: (k) => (k === 'data-lp' ? lp : null) };
  el.closest = (sel) => (sel === '[data-lp]' && lp != null ? el : null);
  return el;
}
function ev(target) {
  const e = { target, defaultPrevented: false, stopped: false, cancelable: true };
  e.preventDefault = () => { e.defaultPrevented = true; };
  e.stopPropagation = () => { e.stopped = true; };
  return e;
}
const flush = () => new Promise((r) => setImmediate(r));
const swallowed = (e) => e.defaultPrevented && e.stopped;

async function longPress(app, lp) {
  app.onBracketTouchStart(ev(slotEl(lp)));
  mock.timers.tick(500);
  await flush();
}

test('the click that ends a long press is dropped, so the cleared winner is not tapped back in', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    await longPress(app, 'r:South:3');
    assert.equal(app.S.bracket.South[3], null, 'cleared by the long press');
    // the slot was redrawn: no touchend reaches the document, the click lands on the new slot
    const click = ev(slotEl('r:South:3'));
    app.onBracketClickCapture(click);
    assert.ok(swallowed(click), 'the click is stopped before any onclick and cancelled');
    const next = ev(slotEl('r:South:3'));
    app.onBracketClickCapture(next);
    assert.ok(!next.defaultPrevented && !next.stopped, 'only that one click');
  } finally { mock.timers.reset(); }
});

test('the same for a Final Four slot', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.ff[1] = 'West-1';
    await longPress(app, 'ff:1');
    assert.equal(app.S.bracket.ff[1], null);
    const click = ev(slotEl('ff:1'));
    app.onBracketClickCapture(click);
    assert.ok(swallowed(click));
  } finally { mock.timers.reset(); }
});

test('a short tap is a tap: its click goes through', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.onBracketTouchStart(ev(slotEl('r:South:3')));
    mock.timers.tick(120);
    app.onBracketTouchEnd(ev(slotEl('r:South:3')));
    const click = ev(slotEl('r:South:3'));
    app.onBracketClickCapture(click);
    assert.ok(!click.defaultPrevented && !click.stopped);
  } finally { mock.timers.reset(); }
});

test('a tap after a long press whose click never came is not dropped', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    await longPress(app, 'r:South:3');
    // the finger lifts, the browser makes no click (some do not after a long hold); then a new tap anywhere
    app.onBracketTouchStart(ev(slotEl(null)));
    const click = ev(slotEl(null));
    app.onBracketClickCapture(click);
    assert.ok(!click.defaultPrevented && !click.stopped, 'a new touch owns its click');
  } finally { mock.timers.reset(); }
});

test('a long press whose touchend did reach the document is cancelled there, and the next click is free', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    await longPress(app, 'r:South:3');
    const end = ev(slotEl('r:South:3'));
    app.onBracketTouchEnd(end);
    assert.equal(end.defaultPrevented, true, 'as before');
    const click = ev(slotEl('r:South:3'));
    app.onBracketClickCapture(click);
    assert.ok(!click.defaultPrevented && !click.stopped);
  } finally { mock.timers.reset(); }
});

test('a press given up before 500 ms (a scroll) drops nothing', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    app.onBracketTouchStart(ev(slotEl('r:South:3')));
    mock.timers.tick(200);
    app.cancelLongPress();
    mock.timers.tick(600);
    await flush();
    assert.equal(app.S.bracket.South[3], 'South-4');
    const click = ev(slotEl('r:South:3'));
    app.onBracketClickCapture(click);
    assert.ok(!click.defaultPrevented && !click.stopped);
  } finally { mock.timers.reset(); }
});
