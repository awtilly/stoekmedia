/*
 * How a dialog opens, is answered and hands the keyboard focus back (_showModal, appPrompt and appConfirm in
 * js/40-ui.js), rule by rule.
 *
 * The browser checks open the dialogs on the real page with real taps and keys. No unit test called these
 * functions, so each small rule in them (the first-moment tap guard, a tap outside the box, Escape and Tab only
 * for the dialog on top, where the focus goes) could be turned around with the unit tests still passing.
 *
 * js/40-ui.js needs a real page, so the functions are cut out of the file and run with a stand-in page and a
 * clock of the test's own.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const JS = path.resolve(__dirname, '..', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8').split('\r\n').join('\n');

function cut(src, head) {
  const from = src.indexOf(head);
  const to = src.indexOf('\n}\n', from);
  assert.ok(from >= 0 && to > from, head + ' is in js/40-ui.js');
  return src.slice(from, to + 2);
}

function thing(extra) {
  const t = { focused: [], listeners: [], isConnected: true };
  t.focus = (opts) => { t.focused.push(opts); };
  t.addEventListener = (type, fn, capture) => { t.listeners.push({ type, fn, capture: capture === true }); };
  return Object.assign(t, extra);
}

/* A stand-in page. w.overlays = the dialogs on the page, bottom first. */
function load() {
  const src = read('40-ui.js');
  const w = { now: 5000000, timers: [], frames: [], overlays: [], keys: [], guardCalls: [], tabCalls: [], active: null, lastInput: null };
  w.body = thing({ appendChild: (o) => { w.overlays.push(o); } });
  w.active = w.body;
  const doc = {
    get activeElement() { return w.active; },
    body: w.body,
    createElement: () => {
      const o = thing({ classes: [], removed: false });
      o.classList = { add: (c) => { o.classes.push(c); }, remove: (c) => { o.classes = o.classes.filter(x => x !== c); } };
      o.box = thing({ style: {} });
      o.querySelector = (s) => {
        if (s === '.modal-box') return o.box;
        if (s === '.modal-input') {
          if (String(o.innerHTML).indexOf('modal-input') < 0) return null;
          if (!o.input) { o.input = thing({ value: 'typed', closest: (c) => (c === '.modal-overlay' ? o : null) }); w.lastInput = o.input; }
          return o.input;
        }
        return null;
      };
      o.remove = () => { o.removed = true; w.overlays = w.overlays.filter(x => x !== o); };
      return o;
    },
    querySelectorAll: (s) => (s === '.modal-overlay' ? w.overlays.slice() : []),
    getElementById: () => w.lastInput,
    addEventListener: (type, fn) => { w.keys.push({ type, fn }); },
    removeEventListener: (type, fn) => { w.keys = w.keys.filter(k => !(k.type === type && k.fn === fn)); }
  };
  const made = new Function('document', 'Date', 'setTimeout', 'requestAnimationFrame', '_dropTapsWhereModalStood', '_keepTabInModal', 'MODAL_TAP_GUARD_MS', 'escapeHtml', 'promptInputAttrs',
    cut(src, 'function _showModal(') + '\n' + cut(src, 'function appPrompt(') + '\n' + cut(src, 'function appConfirm(') + '\nreturn { _showModal, appPrompt, appConfirm };')(
    doc, { now: () => w.now }, (fn, ms) => { w.timers.push({ fn, ms }); }, (fn) => { w.frames.push(fn); },
    (o) => { w.guardCalls.push(o); }, (o, e) => { w.tabCalls.push({ o, e }); }, 350, (s) => String(s), () => '');
  return Object.assign(w, made);
}

function click(o, target) {
  const e = { target, stopped: false, prevented: false };
  e.stopImmediatePropagation = () => { e.stopped = true; };
  e.preventDefault = () => { e.prevented = true; };
  const order = o.listeners.filter(l => l.type === 'click' && l.capture).concat(o.listeners.filter(l => l.type === 'click' && !l.capture));
  for (const l of order) { if (e.stopped) break; l.fn(e); }
  return e;
}
const key = (w, k) => { const e = { key: k }; w.keys.slice().forEach(l => { if (l.type === 'keydown') l.fn(e); }); return e; };
const timer = (w, ms) => w.timers.filter(t => t.ms === ms);
const top = (w) => w.overlays[w.overlays.length - 1];

test('an answered dialog leaves after 200 ms, guards its place and then gives its answer', async () => {
  const w = load();
  const p = w._showModal('<p>hello</p>');
  const o = top(w);
  assert.ok(o.innerHTML.indexOf('<div class="modal-box"><p>hello</p></div>') >= 0);
  let answer = 'none yet';
  p.then(v => { answer = v; });
  o._close('yes');
  assert.deepStrictEqual(w.guardCalls, [o], 'the place where the box stood is guarded from the answer on');
  assert.strictEqual(w.keys.length, 0, 'its key listener is gone at once');
  assert.strictEqual(o.removed, false);
  assert.strictEqual(timer(w, 200).length, 1);
  timer(w, 200)[0].fn();
  assert.strictEqual(o.removed, true);
  await p;
  assert.strictEqual(answer, 'yes');
});

test('taps in the first 350 ms after opening are dropped, before anything else hears them', () => {
  const w = load();
  w._showModal('<p>x</p>');
  const o = top(w);
  const first = o.listeners.filter(l => l.type === 'click')[0];
  assert.strictEqual(first.capture, true);
  let e = click(o, o);
  assert.ok(e.stopped && e.prevented, 'a tap at once');
  w.now += 349;
  e = click(o, o);
  assert.ok(e.stopped && e.prevented, 'a tap after 349 ms');
  assert.strictEqual(w.guardCalls.length, 0, 'the dialog is still open');
  w.now += 1;
  e = click(o, o);
  assert.ok(!e.stopped && !e.prevented, 'a tap after 350 ms is a new tap');
  assert.strictEqual(w.guardCalls.length, 1, 'outside the box: the dialog is cancelled');
});

test('a tap outside the box cancels the dialog, a tap inside the box does not', async () => {
  const w = load();
  const p = w._showModal('<p>x</p>');
  const o = top(w);
  w.now += 1000;
  click(o, o.box);
  assert.strictEqual(w.guardCalls.length, 0);
  assert.strictEqual(timer(w, 200).length, 0);
  click(o, o);
  assert.strictEqual(timer(w, 200).length, 1);
  timer(w, 200)[0].fn();
  assert.strictEqual(await p, null);
});

test('Escape cancels, Tab is handed to the Tab rule, any other key is left alone', async () => {
  const w = load();
  const p = w._showModal('<p>x</p>');
  const o = top(w);
  key(w, 'a');
  key(w, 'Enter');
  assert.strictEqual(w.tabCalls.length, 0);
  assert.strictEqual(w.guardCalls.length, 0);
  const tab = key(w, 'Tab');
  assert.strictEqual(w.tabCalls.length, 1);
  assert.strictEqual(w.tabCalls[0].o, o);
  assert.strictEqual(w.tabCalls[0].e, tab);
  assert.strictEqual(w.guardCalls.length, 0, 'Tab does not close the dialog');
  key(w, 'Escape');
  assert.strictEqual(w.tabCalls.length, 1, 'Escape is not handed to the Tab rule');
  assert.strictEqual(w.guardCalls.length, 1);
  timer(w, 200)[0].fn();
  assert.strictEqual(await p, null);
});

test('with two dialogs open only the one on top answers Escape and Tab', () => {
  const w = load();
  w._showModal('<p>under</p>');
  const under = top(w);
  w._showModal('<p>over</p>');
  const over = top(w);
  assert.notStrictEqual(under, over);
  key(w, 'Tab');
  assert.deepStrictEqual(w.tabCalls.map(c => c.o), [over]);
  key(w, 'Escape');
  assert.deepStrictEqual(w.guardCalls, [over]);
  timer(w, 200)[0].fn();
  key(w, 'Escape');
  assert.deepStrictEqual(w.guardCalls, [over, under], 'once the top one is gone, the one under it answers');
});

test('a dialog with a text box puts the cursor in it at once, without scrolling, and once more if it was lost', () => {
  const w = load();
  w.appPrompt('Your name?');
  const input = top(w).input;
  assert.deepStrictEqual(input.focused, [{ preventScroll: true }]);
  assert.strictEqual(timer(w, 100).length, 1);
  w.active = input;
  timer(w, 100)[0].fn();
  assert.strictEqual(input.focused.length, 1, 'the cursor is there: nothing more');
  w.active = w.body;
  timer(w, 100)[0].fn();
  assert.strictEqual(input.focused.length, 2, 'the cursor was lost: put back');
});

test('Enter in the text box answers with what was typed, another key does not', async () => {
  const w = load();
  const p = w.appPrompt('Your name?');
  const o = top(w), input = o.input;
  assert.strictEqual(timer(w, 50).length, 1);
  timer(w, 50)[0].fn();
  const keys = input.listeners.filter(l => l.type === 'keydown');
  assert.strictEqual(keys.length, 1);
  keys[0].fn({ key: 'a' });
  assert.strictEqual(w.guardCalls.length, 0);
  input.value = 'Ann';
  keys[0].fn({ key: 'Enter' });
  assert.strictEqual(w.guardCalls.length, 1);
  timer(w, 200)[0].fn();
  assert.strictEqual(await p, 'Ann');
});

test('a dialog without a text box takes the focus on its box and gives it back to what opened it', () => {
  const cases = [
    { name: 'focus fell back to the page', active: 'body', back: true },
    { name: 'focus is nowhere', active: 'none', back: true },
    { name: 'the person has moved on to another control', active: 'other', back: false },
    { name: 'the button that opened it is gone from the page', active: 'body', gone: true, back: false }
  ];
  for (const c of cases) {
    const w = load();
    const opener = thing({});
    w.active = opener;
    w.appConfirm('Sure?');
    const o = top(w);
    assert.strictEqual(o.box.tabIndex, -1);
    assert.deepStrictEqual(o.box.focused, [{ preventScroll: true }]);
    if (c.gone) opener.isConnected = false;
    w.active = c.active === 'body' ? w.body : c.active === 'none' ? null : thing({});
    o._close(true);
    timer(w, 200)[0].fn();
    assert.deepStrictEqual(opener.focused, c.back ? [{ preventScroll: true }] : [], c.name);
  }
});

test('a dialog opened with the focus on the page itself gives nothing back', async () => {
  const w = load();
  w.active = w.body;
  const p = w.appConfirm('Sure?');
  const o = top(w);
  o._close(false);
  timer(w, 200)[0].fn();
  assert.deepStrictEqual(w.body.focused, []);
  assert.strictEqual(await p, false);
});

test('the confirm button is the ordinary colour unless the caller says the step is dangerous', () => {
  const w = load();
  w.appConfirm('Sure?');
  assert.ok(top(w).innerHTML.indexOf('btn btn-primary') >= 0);
  assert.ok(top(w).innerHTML.indexOf('btn-danger') < 0);
  w.appConfirm('Sure?', { danger: true, confirmLabel: 'Delete' });
  assert.ok(top(w).innerHTML.indexOf('btn btn-danger') >= 0);
  assert.ok(top(w).innerHTML.indexOf('>Delete<') >= 0);
});
