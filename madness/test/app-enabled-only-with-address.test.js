const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* "Enable" inside the iPhone app. iOS answering "Allow" and the app asking to be registered is not yet a phone that
 * can be reached: the phone's address arrives a moment later (the plugin's 'registration' event), and when the phone
 * could not fetch one nothing arrives at all. The app said "Notifications enabled!" before knowing. It now waits for
 * the address, a refusal, or the end of the wait.
 * (The slices and the stand-in plugin follow native-push.test.js.) */
const ENABLED = 'Notifications enabled!';
function slice(src, from, to) {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  assert.ok(a >= 0 && b > a, 'could not slice ' + from);
  return src.slice(a, b);
}
function sandbox({ receive = 'prompt', registerFires, registerThrows = false } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const code = slice(src, 'let _fcmRegistered', '/* ── Badge API ── */') +
               slice(src, '/* ── Notification Permission Prompt ── */', 'let roomId = null;');
  const t = { toasts: [], writes: [], waits: [], calls: [] };
  const listeners = {};
  t.fire = (name, payload) => { for (const fn of listeners[name] || []) fn(payload); };
  const plugin = {
    perm: receive,
    addListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); return { remove() {} }; },
    async checkPermissions() { t.calls.push('check'); return { receive: this.perm }; },
    async requestPermissions() { t.calls.push('request'); this.perm = this.perm === 'denied' ? 'denied' : 'granted'; return { receive: this.perm }; },
    async register() { t.calls.push('register'); if (registerThrows) throw new Error('plugin'); if (registerFires) t.fire(registerFires[0], registerFires[1]); },
    async removeAllDeliveredNotifications() {}
  };
  const ctx = {
    console: { warn() {} },
    window: { Capacitor: { Plugins: { PushNotifications: plugin } }, location: { pathname: '/index.html', href: '' } },
    isNativeShell: true,
    Notification: undefined,
    navigator: { userAgent: 'iPhone' },
    document: { visibilityState: 'visible', addEventListener() {}, querySelector() { return null; }, createElement() { return { className: '', innerHTML: '' }; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    firebase: { firestore: { FieldValue: { arrayUnion: v => ['union', v], serverTimestamp: () => 'SERVER_TS' } } },
    db: { collection: () => ({ doc: () => ({ collection: () => ({ doc: id => ({ set(data) { t.writes.push({ id, data }); return Promise.resolve(); } }) }) }) }) },
    roomId: 'ROOM1',
    getMyPlayerId: () => 'p1',
    showToast: m => t.toasts.push(m),
    navigate() {},
    S: { phase: 'draft', players: [{ id: 'p1', name: 'Ann', teamIds: [] }] },
    URLSearchParams,
    // the wait is held here and run only when a test says so
    setTimeout: (fn, ms, ...args) => { t.waits.push({ ms, run: () => fn(...args) }); return t.waits.length; }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: '30-state.js#app-enable' });
  t.enable = () => vm.runInContext('requestNotificationPermission()', ctx);
  return t;
}
const tick = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };

test('Enable in the app: nothing is said until the phone has its address, then "Notifications enabled!"', async () => {
  const t = sandbox();
  let done = false;
  const p = t.enable().then(() => { done = true; });
  await tick();
  assert.deepEqual(t.calls, ['check', 'request', 'register']);
  assert.equal(done, false);
  assert.deepEqual(t.toasts, []);
  t.fire('registration', { value: 'address-1' });
  await p;
  assert.deepEqual(t.toasts, [ENABLED]);
  assert.equal(t.writes.length, 1, 'the address is stored for the player');
});

test('Enable in the app: the address arriving while the registration is asked for counts too', async () => {
  const t = sandbox({ registerFires: ['registration', { value: 'address-1' }] });
  await t.enable();
  assert.deepEqual(t.toasts, [ENABLED]);
});

test('Enable in the app: a phone that already has its address answers at once', async () => {
  const t = sandbox({ receive: 'granted', registerFires: ['registration', { value: 'address-1' }] });
  await t.enable();
  await t.enable();
  assert.deepEqual(t.toasts, [ENABLED, ENABLED]);
});

test('Enable in the app: iOS refuses the registration: not "enabled", and not "blocked" either', async () => {
  const t = sandbox();
  const p = t.enable();
  await tick();
  t.fire('registrationError', { error: 'no connection' });
  await p;
  assert.equal(t.toasts.length, 1);
  assert.match(t.toasts[0], /could not sign up/);
  assert.doesNotMatch(t.toasts[0], /blocked/);
  assert.equal(t.writes.length, 0);
});

test('Enable in the app: an event without an address is not an address', async () => {
  const t = sandbox();
  const p = t.enable();
  await tick();
  t.fire('registration', {});
  await p;
  assert.equal(t.toasts.length, 1);
  assert.match(t.toasts[0], /could not sign up/);
});

test('Enable in the app: no answer at all: the player is told after the wait', async () => {
  const t = sandbox();
  let done = false;
  const p = t.enable().then(() => { done = true; });
  await tick();
  assert.equal(done, false);
  assert.equal(t.waits.length, 1);
  assert.ok(t.waits[0].ms >= 10000 && t.waits[0].ms <= 60000, String(t.waits[0].ms));
  t.waits[0].run();
  await p;
  assert.equal(t.toasts.length, 1);
  assert.match(t.toasts[0], /could not sign up/);
  // the address turning up later is still stored, and says nothing more
  t.fire('registration', { value: 'address-late' });
  await tick();
  assert.equal(t.toasts.length, 1);
  assert.equal(t.writes.length, 1);
});

test('Enable in the app: "Don\'t Allow" and a failing plugin are as before', async () => {
  const no = sandbox({ receive: 'denied' });
  await no.enable();
  assert.deepEqual(no.toasts, ['Notifications blocked. You can enable them in Settings.']);
  assert.ok(!no.calls.includes('register'));
  const broken = sandbox({ registerThrows: true });
  await broken.enable();
  assert.deepEqual(broken.toasts, ['Notifications blocked. You can enable them in Settings.']);
});
