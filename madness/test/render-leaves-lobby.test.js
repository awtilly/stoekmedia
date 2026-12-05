const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/*
 * render() draws the pages of a pool; with no room open that pool is the offline one ("Play Offline Instead").
 * Many paths end in render() after waiting for the network (a score answer, a play-in check, a save's answer).
 * When the person has gone Home in the meantime, the lobby is on screen and roomId is null: render() then drew
 * the offline pool's pages over the lobby. render() now leaves a lobby on screen alone, and startLocal(), the one
 * way from the lobby into the offline pool, takes the lobby down before it draws.
 *
 * Both functions are cut out of their files and run in a small context: what is checked is whether render() goes
 * past its first line (it reads document.activeElement right after), not what it draws.
 */
function slice(file, from, to) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8');
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, 'could not locate ' + from + ' in ' + file);
  return src.slice(start, end);
}

function sandbox({ roomId = null, lobby = true } = {}) {
  const seen = { active: 0, loadState: 0, order: [] };
  const page = { lobby }; // is the lobby's markup in the page?
  const document = {
    get activeElement() { seen.active++; throw new Error('past the first line'); },
    getElementById: id => (id === 'app' ? { set innerHTML(v) { if (v === '') page.lobby = false; seen.order.push(v === '' ? 'page emptied' : 'page drawn'); } } : null),
    querySelector: sel => (page.lobby && sel === '.lobby #room-name' ? { id: 'room-name', value: 'HALF-TY' } : null),
  };
  const ctx = {
    document, console: { error() {}, log() {}, warn() {} },
    window: { location: 'https://example.test/madness/?room=OLD', history: { replaceState() {} } },
    URL,
    loadState: () => { seen.loadState++; seen.order.push('loadState'); },
    guardEntryTaps: () => {},
    showToast: () => {},
    escapeHtml: s => String(s), // render()'s own catch block draws the error it caught
  };
  vm.createContext(ctx);
  vm.runInContext('let roomId = ' + JSON.stringify(roomId) + '; let adminUnlocked = false;', ctx);
  vm.runInContext(slice('80-pages.js', 'function render(){', '\nfunction '), ctx, { filename: '80-pages.js#render' });
  vm.runInContext(slice('60-rooms.js', 'function startLocal(){', '\n}') + '\n}', ctx, { filename: '60-rooms.js#startLocal' });
  return { ctx, seen, page, run: code => vm.runInContext(code, ctx) };
}

test('render() with the lobby on screen and no room draws nothing', () => {
  const s = sandbox({ roomId: null, lobby: true });
  s.run('render()');
  assert.equal(s.seen.active, 0, 'render() went on to draw the offline pool over the lobby');
  assert.equal(s.page.lobby, true, 'the lobby (and its half-typed room name) is still there');
});

test('render() draws the offline pool when its pages are on screen', () => {
  const s = sandbox({ roomId: null, lobby: false });
  s.run('render()');
  assert.equal(s.seen.active, 1);
});

test('render() draws a room even while the lobby markup is still in the page (create / join / rejoin)', () => {
  const s = sandbox({ roomId: 'POOL', lobby: true });
  s.run('render()');
  assert.equal(s.seen.active, 1);
});

test('"Play Offline Instead" still opens the offline pool: the lobby is taken down, then the pool is drawn', () => {
  const s = sandbox({ roomId: null, lobby: true });
  s.run('startLocal()');
  assert.equal(s.seen.active, 1, 'startLocal() must get past the lobby check in render()');
  assert.deepEqual(s.seen.order.slice(0, 2), ['page emptied', 'loadState']);
});

test('the first draw of the app with no room at all (?tab=live on an empty page) is not held back', () => {
  const s = sandbox({ roomId: null, lobby: false });
  s.run('render()');
  assert.equal(s.seen.active, 1);
});
