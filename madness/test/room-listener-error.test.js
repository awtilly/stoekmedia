const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The room listener reports an error (the connection to Firestore is refused or lost for good): the app says
 * "Connection error — working offline" and keeps what is on the screen. No test reached that line (found by listing
 * the lines the whole suite never runs). No app code changes with this file. */
function listeningApp() {
  const app = createApp();
  app.unsubRoom = null; app._roomGeneration = 0; app._pickInFlight = false;
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  const l = { fail: null, stopped: 0 };
  app.db = { collection: () => ({ doc: id => ({ id, onSnapshot: (ok, err) => { l.fail = err; return () => { l.stopped++; }; } }) }) };
  return { app, l };
}

test('a listener error says "working offline" and leaves the pool on screen as it is', () => {
  const { app, l } = listeningApp();
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }];
    app.connectToRoom('AAAA');
    assert.equal(typeof l.fail, 'function', 'the app listens with an error handler');
    const before = JSON.stringify(app.S.players);
    l.fail(Object.assign(new Error('refused'), { code: 'permission-denied' }));
    assert.equal(app.toasts.length, 1);
    assert.match(app.toasts[0], /^Connection error/);
    assert.match(app.toasts[0], /working offline$/);
    assert.equal(JSON.stringify(app.S.players), before);
  } finally { console.warn = realWarn; }
});
