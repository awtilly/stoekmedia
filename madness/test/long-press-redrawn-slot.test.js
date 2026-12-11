// A redraw while the finger is down (a score check, a change from another phone) takes the touched slot off the
// page, so its touchend never reaches the document and nothing stopped the long-press timer: a plain tap set the
// winner and half a second later the forgotten timer cleared it again. A timer whose slot is gone does nothing.
// (Seen with a real tap in headless Chrome, phone emulation; these tests cover the glue.)
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

function slotEl(lp, connected) {
  const el = { isConnected: connected, getAttribute: (k) => (k === 'data-lp' ? lp : null) };
  el.closest = (sel) => (sel === '[data-lp]' && lp != null ? el : null);
  return el;
}
const ev = (target) => ({ target, preventDefault() {}, stopPropagation() {} });
const flush = () => new Promise((r) => setImmediate(r));

test('a tap whose slot was redrawn under the finger: the winner it set is not cleared half a second later', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    const touched = slotEl('r:South:3', true);
    app.onBracketTouchStart(ev(touched));
    touched.isConnected = false;          // the redraw: this slot is gone, no touchend will reach the document
    app.S.bracket.South[3] = 'South-4';   // the tap landed on the slot drawn in its place
    mock.timers.tick(500);
    await flush();
    assert.equal(app.S.bracket.South[3], 'South-4', 'still the winner');
    const click = { target: slotEl('r:South:3', true), defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    app.onBracketClickCapture(click);
    assert.equal(click.defaultPrevented, false, 'and the next tap is not swallowed');
  } finally { mock.timers.reset(); }
});

test('the same in the Final Four view', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    const touched = slotEl('ff:0', true);
    app.onBracketTouchStart(ev(touched));
    touched.isConnected = false;
    app.S.bracket.ff[0] = 'South-1';
    mock.timers.tick(500);
    await flush();
    assert.equal(app.S.bracket.ff[0], 'South-1');
  } finally { mock.timers.reset(); }
});

test('a long press on a slot that stays on the page still clears it', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    app.onBracketTouchStart(ev(slotEl('r:South:3', true)));
    mock.timers.tick(500);
    await flush();
    assert.equal(app.S.bracket.South[3], null);
  } finally { mock.timers.reset(); }
});

test('a slot object without the connected flag (older test doubles) is treated as on the page', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const app = createApp();
    app.S.bracket.South[3] = 'South-4';
    app.onBracketTouchStart(ev(slotEl('r:South:3', undefined)));
    mock.timers.tick(500);
    await flush();
    assert.equal(app.S.bracket.South[3], null);
  } finally { mock.timers.reset(); }
});
