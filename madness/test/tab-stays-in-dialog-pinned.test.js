const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/* Tab and Shift+Tab inside an open dialog (_keepTabInModal in js/40-ui.js). The browser checks press real Tab keys;
 * no unit test called the function, so each of its rules could be turned around with the whole unit suite green.
 * The dialog here is a stand-in with three stops (a text box and two buttons). No app code changes with this file. */

// js/40-ui.js needs a real page, so the function is cut out of the file and given a stand-in page.
function cut() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '40-ui.js'), 'utf8').split('\r\n').join('\n');
  const from = src.indexOf('function _keepTabInModal(overlay, e) {'), to = src.indexOf('\n}\n', from);
  assert.ok(from >= 0 && to > from, '_keepTabInModal() is in js/40-ui.js');
  return new Function('document', src.slice(from, to + 2) + '\nreturn _keepTabInModal;');
}
function dialog(parts, focusAt) {
  const got = [];
  const stops = parts.map((p, i) => ({ i, disabled: !!p.disabled, getClientRects: () => (p.hidden ? [] : [{}]), focus() { got.push(i); } }));
  const keep = cut()({ activeElement: focusAt == null ? {} : stops[focusAt] });
  const overlay = { querySelectorAll: () => stops };
  const press = (shiftKey) => { const e = { shiftKey: !!shiftKey, stopped: 0, preventDefault() { this.stopped++; } }; keep(overlay, e); return e.stopped; };
  return { got, press };
}
const three = [{}, {}, {}];

test('dialog: Tab in the middle is left to the browser, in both directions', () => {
  const d = dialog(three, 1);
  assert.equal(d.press(false), 0);
  assert.equal(d.press(true), 0);
  assert.deepEqual(d.got, []);
});

test('dialog: Tab on the first stop goes on by itself, Shift+Tab there wraps to the last', () => {
  const d = dialog(three, 0);
  assert.equal(d.press(false), 0);
  assert.deepEqual(d.got, []);
  assert.equal(d.press(true), 1);
  assert.deepEqual(d.got, [2]);
});

test('dialog: Tab on the last stop wraps to the first, Shift+Tab there goes back by itself', () => {
  const d = dialog(three, 2);
  assert.equal(d.press(true), 0);
  assert.deepEqual(d.got, []);
  assert.equal(d.press(false), 1);
  assert.deepEqual(d.got, [0]);
});

test('dialog: with the focus outside the dialog, Tab enters at the first stop and Shift+Tab at the last', () => {
  const d = dialog(three, null);
  assert.equal(d.press(false), 1);
  assert.equal(d.press(true), 1);
  assert.deepEqual(d.got, [0, 2]);
});

test('dialog: a disabled or hidden control is not a stop', () => {
  const d = dialog([{ disabled: true }, {}, {}, { hidden: true }], 2);
  assert.equal(d.press(false), 1, 'the last usable stop wraps');
  assert.deepEqual(d.got, [1], 'to the first usable one');
});

test('dialog: with nothing to stop at, Tab is held and nothing is focused', () => {
  const d = dialog([{ disabled: true }, { hidden: true }], null);
  assert.equal(d.press(false), 1);
  assert.deepEqual(d.got, []);
});
