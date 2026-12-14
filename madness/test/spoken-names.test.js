/*
 * Spoken names for screen readers (VoiceOver / TalkBack).
 *
 * The pages are HTML strings. Some controls in them were a bare symbol (the lobby's move arrows and remove
 * button, the day arrows on Scores) or a bare field (the Points Per Round boxes, the Upset Bonus switch, the
 * seed filter, the Year box, a dialog's text box): a screen reader said "black up-pointing triangle, button" or
 * only "button". nameControls() in js/40-ui.js names them after every redraw and only fills blanks.
 *
 * js/40-ui.js needs a real page, so the function is cut out of the file and run against small stand-in
 * elements. The last test pins the markup the function looks for, so a renamed class shows up here.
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
  const e = {
    tagName: tag.toUpperCase(),
    textContent: o.text || '',
    previousElementSibling: o.prev || null,
    firstElementChild: o.first || null,
    classList: { contains: (c) => (o.classes || []).includes(c) },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    querySelector: (s) => (o.q || {})[s] || null,
    closest: (s) => (o.closest || {})[s] || null,
    attrs
  };
  return e;
}
const page = (map) => ({ querySelectorAll: (s) => map[s] || [] });

test('the lobby arrows and the remove button say whose row they are in', () => {
  const nameControls = load();
  const row = el('div', { q: { 'span:nth-child(2)': el('span', { text: '  Ann \n Lee ' }) } });
  const up = el('button', { text: '▲', attrs: { onclick: 'movePlayer(0,-1)' }, closest: { '.player-row': row } });
  const down = el('button', { text: '▼', attrs: { onclick: 'movePlayer(0,1)' }, closest: { '.player-row': row } });
  const gone = el('button', { text: '✕', attrs: { onclick: "removePlayer('p1')" }, closest: { '.player-row': row } });
  const asked = el('button', { text: '✕', attrs: { onclick: "removePlayerAsked('p1')" }, closest: { '.player-row': row } });
  const other = el('button', { text: 'Claim', attrs: { onclick: "claimPlayer('p1')" }, closest: { '.player-row': row } });
  nameControls(page({ '.player-row button': [up, down, gone, asked, other] }));
  assert.strictEqual(up.attrs['aria-label'], 'Move Ann Lee up');
  assert.strictEqual(down.attrs['aria-label'], 'Move Ann Lee down');
  assert.strictEqual(gone.attrs['aria-label'], 'Remove Ann Lee');
  assert.strictEqual(asked.attrs['aria-label'], 'Remove Ann Lee');
  assert.strictEqual(other.attrs['aria-label'], undefined, 'a button with its own words is left alone');
});

test('a symbol-only button takes its tooltip as its name; a worded button does not', () => {
  const nameControls = load();
  const prev = el('button', { text: '‹', attrs: { title: 'Previous day' } });
  const worded = el('button', { text: 'Today', attrs: { title: 'Back to today' } });
  nameControls(page({ 'button[title]': [prev, worded] }));
  assert.strictEqual(prev.attrs['aria-label'], 'Previous day');
  assert.strictEqual(worded.attrs['aria-label'], undefined);
});

test('an on / off switch says what it switches and which way it is', () => {
  const nameControls = load();
  const caption = el('div', { first: el('div', { text: 'Upset Bonus' }), text: 'Upset Bonus Upsets award bonus' });
  const on = el('button', { classes: ['toggle', 'on'], prev: caption });
  const off = el('button', { classes: ['toggle', 'off'], prev: caption });
  nameControls(page({ 'button.toggle': [on, off] }));
  assert.strictEqual(on.attrs.role, 'switch');
  assert.strictEqual(on.attrs['aria-checked'], 'true');
  assert.strictEqual(off.attrs['aria-checked'], 'false');
  assert.strictEqual(on.attrs['aria-label'], 'Upset Bonus');
});

test('fields are named by the short caption in front of them', () => {
  const nameControls = load();
  const points = el('input', { attrs: { type: 'number', onchange: 'changeScoring(1,this.value)' }, prev: el('div', { text: 'Round of 64' }) });
  const year = el('input', { attrs: { type: 'number' }, prev: el('div', { first: el('div', { text: 'Year' }), text: 'Year Auto-detected: 2027' }) });
  const seed = el('select', { prev: el('span', { text: 'Seed', classes: ['label'] }) });
  const team = el('input', { attrs: { placeholder: 'e.g. Duke' }, prev: el('span', { text: 'Team Name', classes: ['label'] }) });
  const example = el('input', { attrs: { placeholder: 'Room code...' }, prev: el('div', { text: 'Join a room' }) });
  const afterButton = el('input', { prev: el('button', { text: 'Join' }) });
  const longText = el('input', { prev: el('div', { text: 'Paste one team per line, as name, seed, region; lines that do not fit are skipped' }) });
  const filter = el('select', { classes: ['seed-filter'] });
  nameControls(page({
    'input[onchange^="changeScoring("]': [points],
    'select.seed-filter': [filter],
    'input, select, textarea': [points, year, seed, team, example, afterButton, longText, filter]
  }));
  assert.strictEqual(points.attrs['aria-label'], 'Round of 64 points');
  assert.strictEqual(year.attrs['aria-label'], 'Year');
  assert.strictEqual(seed.attrs['aria-label'], 'Seed');
  assert.strictEqual(team.attrs['aria-label'], 'Team Name', 'a real caption wins over the example text');
  assert.strictEqual(example.attrs['aria-label'], undefined, 'an example text stays the name when no caption stands there');
  assert.strictEqual(afterButton.attrs['aria-label'], undefined, 'a button in front of a field is not its caption');
  assert.strictEqual(longText.attrs['aria-label'], undefined, 'a whole sentence is not a caption');
  assert.strictEqual(filter.attrs['aria-label'], 'Filter teams by seed');
});

test('a name that is already there is never replaced', () => {
  const nameControls = load();
  const b = el('button', { text: '‹', attrs: { title: 'Previous day', 'aria-label': 'Earlier games' } });
  const f = el('select', { attrs: { 'aria-label': 'Pick a seed' }, classes: ['seed-filter'] });
  nameControls(page({ 'button[title]': [b], 'select.seed-filter': [f], 'input, select, textarea': [f] }));
  assert.strictEqual(b.attrs['aria-label'], 'Earlier games');
  assert.strictEqual(f.attrs['aria-label'], 'Pick a seed');
});

test('a dialog is announced as a dialog and its text box carries the question', () => {
  const nameControls = load();
  const input = el('input', { classes: ['modal-input'] });
  const box = el('div', { q: { '.modal-title': el('div', { text: 'Admin PIN' }), '.modal-msg': el('div', { text: 'Enter the 4-digit PIN' }), '.modal-input': input } });
  const plain = el('div', { q: { '.modal-msg': el('div', { text: 'Remove Bo from this pool?' }) } });
  nameControls(page({ '.modal-box': [box, plain] }));
  assert.strictEqual(box.attrs.role, 'dialog');
  assert.strictEqual(box.attrs['aria-modal'], undefined, 'not marked modal until it is tried with VoiceOver');
  assert.strictEqual(box.attrs['aria-label'], 'Admin PIN');
  assert.strictEqual(input.attrs['aria-label'], 'Enter the 4-digit PIN');
  assert.strictEqual(plain.attrs['aria-label'], 'Remove Bo from this pool?');
});

test('drawings inside buttons are skipped, and a missing page is no error', () => {
  const nameControls = load();
  const svg = el('svg');
  nameControls(page({ 'button svg': [svg] }));
  assert.strictEqual(svg.attrs['aria-hidden'], 'true');
  assert.doesNotThrow(() => nameControls(null));
  assert.doesNotThrow(() => nameControls({}));
});

// The lines that run when js/40-ui.js loads (the observer and the early toast element), run on a stand-in page.
function boot(existingToast) {
  const src = read('40-ui.js');
  const from = src.indexOf('\nif (typeof MutationObserver');
  const to = src.indexOf('/* ── In-App Modal System', from);
  assert.ok(from >= 0 && to > from, 'the load-time lines are in js/40-ui.js');
  const added = [], watched = [];
  const document = {
    documentElement: {},
    body: { appendChild: (e) => added.push(e) },
    getElementById: (id) => (id === 'toast' ? existingToast || null : null),
    createElement: (tag) => el(tag)
  };
  class MutationObserver { constructor(fn) { this.fn = fn; } observe(target, opts) { watched.push({ target, opts, fn: this.fn }); } }
  const named = [];
  new Function('document', 'MutationObserver', 'nameControls', src.slice(from, to))(document, MutationObserver, (r) => named.push(r));
  return { added, watched, named, document };
}

test('the message line at the bottom is on the page, as a status line, before the first message', () => {
  const { added, watched, named, document } = boot(null);
  assert.strictEqual(added.length, 1);
  assert.strictEqual(added[0].id, 'toast', 'the element showToast() looks for');
  assert.strictEqual(added[0].className, 'toast', 'not shown: showToast() adds "show"');
  assert.strictEqual(added[0].attrs.role, 'status');
  assert.strictEqual(added[0].textContent, '', 'empty until a message comes');
  // and every redraw runs the naming again, on the whole page
  assert.strictEqual(watched.length, 1);
  assert.deepStrictEqual(watched[0].opts, { childList: true, subtree: true });
  watched[0].fn();
  assert.deepStrictEqual(named, [document]);
});

test('a message line that is already there is not added twice, and gets the status role', () => {
  const nameControls = load();
  const old = el('div', { text: 'Room ABC12 not found' });
  assert.strictEqual(boot(old).added.length, 0);
  nameControls(page({ '#toast': [old] }));
  assert.strictEqual(old.attrs.role, 'status');
  assert.strictEqual(old.textContent, 'Room ABC12 not found', 'the message itself is not touched');
});

test('the markup nameControls looks for is still what the pages draw', () => {
  const pages = read('80-pages.js'), ui = read('40-ui.js');
  for (const piece of ['class="player-row"', 'onclick="movePlayer(${i},-1)"', 'onclick="movePlayer(${i},1)"', 'onclick="removePlayer',
    'class="toggle ${', 'onchange="changeScoring(${r},this.value)"', 'class="seed-filter"', 'title="Previous day"', 'title="Next day"']) {
    assert.ok(pages.includes(piece), 'js/80-pages.js still draws ' + piece);
  }
  for (const piece of ['class="modal-box"', 'class="modal-msg"', 'class="modal-title"', 'class="modal-input"']) {
    assert.ok(ui.includes(piece), 'js/40-ui.js still draws ' + piece);
  }
  assert.ok(ui.includes('new MutationObserver(() => nameControls(document))'), 'the names are given again after every redraw');
});
