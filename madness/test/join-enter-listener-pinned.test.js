const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* Enter in the join form (js/50-auth.js) works through ONE listener that the file puts on the page when it loads.
 * The other tests call the handler directly, so the line that puts it there could be turned around or switched off
 * with every test still passing, and Enter would do nothing again for real users. The test harness loads the app
 * only once and with a page of its own, so the file is loaded here by itself, each time with a page of the test's.
 * No app code changes with this file. */

const src = fs.readFileSync(path.join(__dirname, '..', 'js', '50-auth.js'), 'utf8');
function load(globals) {
  const ctx = vm.createContext(globals);
  vm.runInContext(src, ctx, { filename: '50-auth.js' });
  return ctx;
}

test('join form: loading the app puts its Enter handler on the page, once, for key presses', () => {
  const heard = [];
  const ctx = load({ document: { addEventListener: (type, fn) => heard.push([type, fn]) } });
  assert.equal(heard.length, 1);
  assert.equal(heard[0][0], 'keydown');
  assert.equal(heard[0][1], ctx.onJoinFormKey);
  assert.equal(typeof ctx.onJoinFormKey, 'function');
});

test('join form: the file loads where there is no page at all', () => {
  const ctx = load({});
  assert.equal(typeof ctx.onJoinFormKey, 'function');
});

test('join form: the file loads with a page that cannot listen, or with an empty one', () => {
  assert.equal(typeof load({ document: {} }).onJoinFormKey, 'function');
  assert.equal(typeof load({ document: null }).onJoinFormKey, 'function');
  assert.equal(typeof load({ document: { addEventListener: 'yes' } }).onJoinFormKey, 'function');
});
