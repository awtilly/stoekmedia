const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* "Enable" on the notification banner (website). The browser's "Allow" is only the permission: the browser then has
 * to sign up with its push service and hand back an address for this phone. That step can fail for good (push
 * messaging switched off in the browser, a private window, no service worker) or never answer, and the banner said
 * "Notifications enabled!" all the same. It now says so only when the sign-up worked.
 *
 * js/30-state.js initialises Firebase at top level, so only two slices are evaluated here (the pattern of
 * fcm-token-once.test.js): `let _fcmRegistered` to the end of initFCM(), and requestNotificationPermission() with
 * the two constants in front of it. */
const ENABLED = 'Notifications enabled!';
function slice(src, from, fn) {
  const fnStart = src.indexOf(fn, from);
  const m = /\r?\n\}\r?\n/.exec(src.slice(fnStart));
  assert.ok(from > 0 && fnStart >= from && m, 'could not locate ' + fn);
  return src.slice(from, fnStart + m.index + m[0].length);
}
function sandbox({ permission = 'granted', token = 'tok-1', getToken, messaging, ready, native = false, nativeOk = true } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const a = slice(src, src.indexOf('let _fcmRegistered'), 'async function initFCM');
  const reqAt = src.indexOf('async function requestNotificationPermission');
  const constAt = src.indexOf('const FCM_SIGNUP_WAIT_MS');
  const b = slice(src, constAt > 0 && constAt < reqAt ? constAt : reqAt, 'async function requestNotificationPermission');
  const t = { toasts: [], writes: [], waits: [], badge: 0, asked: 0 };
  const ctx = {
    console: { warn() {} },
    window: { Notification: true },
    Notification: { permission: 'default', requestPermission: async () => { t.asked++; ctx.Notification.permission = permission; return permission; } },
    navigator: { serviceWorker: { ready: ready || Promise.resolve({ scope: '/' }) } },
    firebase: {
      messaging: messaging || (() => ({ getToken: getToken || (async () => token) })),
      firestore: { FieldValue: { arrayUnion: v => ['union', v], serverTimestamp: () => 'SERVER_TS' } }
    },
    db: { collection: () => ({ doc: () => ({ collection: () => ({ doc: id => ({ set(data) { t.writes.push({ id, data }); return Promise.resolve(); } }) }) }) }) },
    roomId: 'ROOM1',
    S: { players: [{ id: 'p1', name: 'Ann', teamIds: [] }] },
    getMyPlayerId: () => 'p1',
    VAPID_KEY: 'k',
    isNativeShell: native,
    initNativePush: async () => nativeOk,
    nativeTokenArrives: async () => true, // (the app's own wait for the phone's address: app-enabled-only-with-address.test.js)
    showToast: (text, ms) => { t.toasts.push(text); t.toastMs = ms; },
    updateAppBadge: () => { t.badge++; },
    // The wait for a sign-up that never answers: held here, and run only when a test says so.
    setTimeout: (fn, ms, ...args) => { t.waits.push({ ms, run: () => fn(...args) }); return t.waits.length; },
    Promise, Array
  };
  vm.createContext(ctx);
  vm.runInContext(a + '\n' + b, ctx, { filename: '30-state.js#notifications' });
  t.enable = () => vm.runInContext('requestNotificationPermission()', ctx);
  t.initFCM = () => vm.runInContext('initFCM()', ctx);
  return t;
}
const tick = () => new Promise(r => setImmediate(r));

test('Enable: the browser signed up: "Notifications enabled!" and the address is stored for the player', async () => {
  const t = sandbox();
  await t.enable();
  assert.deepEqual(t.toasts, [ENABLED]);
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].id, 'p1');
  assert.equal(t.badge, 1);
});

test('Enable: allowed, but the sign-up is refused: not "enabled", and nothing is stored', async () => {
  const t = sandbox({ getToken: async () => { throw Object.assign(new Error('Registration failed - push service error'), { name: 'AbortError' }); } });
  await t.enable();
  assert.equal(t.toasts.length, 1);
  assert.notEqual(t.toasts[0], ENABLED);
  assert.match(t.toasts[0], /could not sign up/);
  assert.equal(t.writes.length, 0);
  assert.equal(t.badge, 1, 'the badge does not depend on push');
});

test('Enable: allowed, but the browser hands back no address: not "enabled"', async () => {
  for (const token of ['', null, undefined]) {
    const t = sandbox({ getToken: async () => token });
    await t.enable();
    assert.equal(t.toasts.length, 1);
    assert.notEqual(t.toasts[0], ENABLED, 'token ' + String(token));
    assert.equal(t.writes.length, 0);
  }
});

test('Enable: a browser without push messaging at all: not "enabled"', async () => {
  const t = sandbox({ messaging: () => { throw new Error('messaging/unsupported-browser'); } });
  await t.enable();
  assert.equal(t.toasts.length, 1);
  assert.notEqual(t.toasts[0], ENABLED);
});

test('Enable: a sign-up that never answers (no service worker): the player is told after the wait, not left with nothing', async () => {
  const t = sandbox({ ready: new Promise(() => {}) });
  let settled = false;
  const p = t.enable().then(() => { settled = true; });
  await tick(); await tick();
  assert.equal(settled, false, 'still waiting');
  assert.deepEqual(t.toasts, []);
  assert.equal(t.waits.length, 1);
  assert.ok(t.waits[0].ms >= 10000 && t.waits[0].ms <= 60000, 'a first sign-up can take some seconds: ' + t.waits[0].ms);
  t.waits[0].run();
  await p;
  assert.equal(t.toasts.length, 1);
  assert.notEqual(t.toasts[0], ENABLED);
  assert.match(t.toasts[0], /could not sign up/);
});

test('Enable: the wait running out after a sign-up that worked changes nothing', async () => {
  const t = sandbox();
  await t.enable();
  for (const w of t.waits) w.run();
  await tick();
  assert.deepEqual(t.toasts, [ENABLED]);
});

test('Enable: "Block" and a closed question are as before', async () => {
  const no = sandbox({ permission: 'denied' });
  await no.enable();
  assert.deepEqual(no.toasts, ['Notifications blocked. You can enable them in browser settings.']);
  assert.equal(no.writes.length, 0);
  const closed = sandbox({ permission: 'default' });
  await closed.enable();
  assert.deepEqual(closed.toasts, []);
  assert.equal(closed.asked, 1);
});

test('Enable inside the iPhone app is as before: the plugin\'s answer decides', async () => {
  const yes = sandbox({ native: true, nativeOk: true });
  await yes.enable();
  assert.deepEqual(yes.toasts, [ENABLED]);
  assert.equal(yes.asked, 0, 'the browser question is not asked in the app');
  const no = sandbox({ native: true, nativeOk: false });
  await no.enable();
  assert.deepEqual(no.toasts, ['Notifications blocked. You can enable them in Settings.']);
});

test('initFCM (also run on every pool update): true only with an address, never a rejection', async () => {
  const a = sandbox();
  await a.enable();
  assert.equal(await a.initFCM(), true);
  const b = sandbox({ getToken: async () => { throw new Error('offline'); } });
  await b.enable();
  assert.ok(!(await b.initFCM()));
  const c = sandbox({ permission: 'denied' });
  await c.enable();
  assert.ok(!(await c.initFCM()), 'no permission: nothing is asked');
});
