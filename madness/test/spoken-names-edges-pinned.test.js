/*
 * Spoken names for screen readers: the edges of two rules of nameControls() in js/40-ui.js.
 *
 * test/spoken-names.test.js covers the ordinary cases. These are the cases at the edge of a rule, where a
 * one-character slip in the function would go unnoticed by the other tests:
 *   - an on / off switch whose caption is plain text (no inner element), and a switch with nothing in front;
 *   - a field caption of exactly 40 characters (still a caption) and one of 41 (a sentence, not a caption).
 *
 * js/40-ui.js needs a real page, so the function is cut out of the file and run against small stand-in
 * elements, as in test/spoken-names.test.js.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const JS = path.resolve(__dirname, '..', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8').split('\r\n').join('\n');

function load() {
  const src = read('40-ui.js');
  const from = src.indexOf('function nameControls(');
  const to = src.indexOf('\nif (typeof MutationObserver', from);
  assert.ok(from >= 0 && to > from, 'nameControls() is in js/40-ui.js');
  return new Function(src.slice(from, to) + '\nreturn nameControls;')();
}

function el(tag, o = {}) {
  const attrs = Object.assign({}, o.attrs);
  return {
    tagName: tag.toUpperCase(),
    textContent: o.text || '',
    previousElementSibling: o.prev || null,
    firstElementChild: o.first || null,
    classList: { contains: (c) => (o.classes || []).includes(c) },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    querySelector: () => null,
    closest: () => null,
    attrs
  };
}
const page = (map) => ({ querySelectorAll: (s) => map[s] || [] });

test('a switch whose caption is plain text takes that text as its name', () => {
  const nameControls = load();
  const plain = el('div', { text: '  Draft\n Clock ' });
  const sw = el('button', { classes: ['toggle', 'on'], prev: plain });
  nameControls(page({ 'button.toggle': [sw] }));
  assert.strictEqual(sw.attrs['aria-label'], 'Draft Clock');
  assert.strictEqual(sw.attrs.role, 'switch');
});

test('a switch with nothing in front of it is still a switch, without a name and without an error', () => {
  const nameControls = load();
  const alone = el('button', { classes: ['toggle'] });
  const after = el('button', { classes: ['toggle', 'on'], prev: el('div', { text: 'Sounds' }) });
  assert.doesNotThrow(() => nameControls(page({ 'button.toggle': [alone, after] })));
  assert.strictEqual(alone.attrs.role, 'switch');
  assert.strictEqual(alone.attrs['aria-checked'], 'false');
  assert.strictEqual(alone.attrs['aria-label'], undefined);
  assert.strictEqual(after.attrs['aria-label'], 'Sounds', 'the switches after it are still named');
});

test('a caption of 40 characters names its field, one of 41 does not', () => {
  const nameControls = load();
  const forty = 'Seed number of the team in its region ok';
  const fortyOne = forty + '!';
  assert.strictEqual(forty.length, 40);
  assert.strictEqual(fortyOne.length, 41);
  const a = el('input', { prev: el('div', { text: forty }) });
  const b = el('input', { prev: el('div', { text: fortyOne }) });
  const c = el('input', { prev: el('div', { text: '  ' + forty + ' \n ' }) });
  nameControls(page({ 'input, select, textarea': [a, b, c] }));
  assert.strictEqual(a.attrs['aria-label'], forty);
  assert.strictEqual(b.attrs['aria-label'], undefined);
  assert.strictEqual(c.attrs['aria-label'], forty, 'spaces around the caption do not count');
});
