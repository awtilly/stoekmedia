const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/*
 * The browser's "online" / "offline" events redraw the pool pages so the Offline badge in the header follows the
 * connection. render() draws a pool, and with no room open that is the offline pool: while the LOBBY was on screen
 * a connection change replaced it with the offline pool's pages.
 *
 * js/30-state.js initialises Firebase at top level, so only the slice from `let isOnline` to the audio warm-up is
 * evaluated here, in its own context, with the listeners captured.
 */
function sandbox({ roomId = null, lobby = true, onLine = true } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const start = src.indexOf('let isOnline');
  const end = src.indexOf('// Warm up AudioContext', start);
  assert.ok(start > 0 && end > start, 'could not locate the connection handlers in 30-state.js');
  const listeners = {};
  const calls = { render: 0, toasts: [] };
  const ctx = {
    navigator: { onLine },
    window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
    document: { getElementById: id => (id === 'room-name' && ctx.__lobby ? { id, value: 'HALF-TY' } : null) },
    render: () => { calls.render++; },
    showToast: m => { calls.toasts.push(m); },
    roomId,
    __lobby: lobby,
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(start, end), ctx, { filename: '30-state.js#connection' });
  return { ctx, calls, listeners, isOnline: () => vm.runInContext('isOnline', ctx) };
}

test('a connection change with the lobby on screen leaves the lobby alone', () => {
  const s = sandbox({ roomId: null, lobby: true });
  s.listeners.offline();
  assert.equal(s.calls.render, 0, 'render() would draw the offline pool over the lobby');
  assert.equal(s.isOnline(), false);
  assert.deepEqual(s.calls.toasts, ['You are offline']);
  s.listeners.online();
  assert.equal(s.calls.render, 0);
  assert.equal(s.isOnline(), true);
  assert.deepEqual(s.calls.toasts, ['You are offline', 'Back online']);
});

test('in a room the pages are redrawn so the Offline badge follows the connection', () => {
  const s = sandbox({ roomId: 'POOL', lobby: false });
  s.listeners.offline();
  assert.equal(s.calls.render, 1);
  assert.equal(s.isOnline(), false);
  s.listeners.online();
  assert.equal(s.calls.render, 2);
  assert.equal(s.isOnline(), true);
  assert.deepEqual(s.calls.toasts, ['You are offline', 'Back online']);
});

test('the offline pool (no room, its pages on screen) is redrawn as before', () => {
  const s = sandbox({ roomId: null, lobby: false });
  s.listeners.offline();
  s.listeners.online();
  assert.equal(s.calls.render, 2);
});

test('unchanged: once a room code is set the redraw happens, even while the lobby markup is still in the page', () => {
  const s = sandbox({ roomId: 'POOL', lobby: true });
  s.listeners.offline();
  assert.equal(s.calls.render, 1);
});
