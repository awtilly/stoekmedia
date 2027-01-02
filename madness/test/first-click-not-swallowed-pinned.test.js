const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The click that ends a touch whose long press fired is dropped (see long-press-clear-stays.test.js). The mark for
 * that starts out "no": a click made with a mouse right after the page has loaded, with no touch before it, is an
 * ordinary click. Were the mark to start out "yes", the first click on a desktop would do nothing.
 * This must stay the FIRST thing this file does with the app: the mark is a module-level value, and any touch
 * resets it. No app code changes with this file. */
test('the first click after loading, with no touch before it, is not dropped', () => {
  const app = createApp();
  let prevented = 0, stopped = 0;
  app.onBracketClickCapture({ preventDefault() { prevented++; }, stopPropagation() { stopped++; } });
  assert.equal(prevented, 0, 'the click keeps its default action');
  assert.equal(stopped, 0, 'the click reaches the button under it');
});
