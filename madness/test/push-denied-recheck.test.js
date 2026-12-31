const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/*
 * Inside the iOS app, "Notifications blocked. You can enable them in Settings." was a dead end: the app asked iOS
 * once per start where permission stood and kept a "denied" for good, so a person who switched notifications on in
 * Settings and came straight back got nothing registered until the app was closed and started again.
 * The same two slices of js/30-state.js as native-push.test.js, with a document that keeps its listeners so a test
 * can bring the app back to the front.
 */
function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  assert.ok(a > 0 && b > a, 'could not locate ' + startMarker + ' .. ' + endMarker + ' in 30-state.js');
  return src.slice(a, b);
}

function sandbox(receive) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const code = slice(src, 'let _fcmRegistered', '/* ── Badge API ── */') +
               slice(src, '/* ── Notification Permission Prompt ── */', 'let roomId = null;');
  const plugin = {
    calls: [],
    listeners: {},
    perm: receive,
    addListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); return { remove() {} }; },
    async checkPermissions() { this.calls.push('check'); return { receive: this.perm }; },
    async requestPermissions() { this.calls.push('request'); this.perm = this.perm === 'denied' ? 'denied' : 'granted'; return { receive: this.perm }; },
    async register() { this.calls.push('register'); },
    async removeAllDeliveredNotifications() { this.calls.push('clear'); },
    fire(name, payload) { for (const fn of this.listeners[name] || []) fn(payload); }
  };
  const writes = [], toasts = [], banners = [], docListeners = {};
  const ctx = {
    console: { warn() {} },
    window: { Capacitor: { Plugins: { PushNotifications: plugin } }, location: { pathname: '/index.html', href: '' } },
    isNativeShell: true,
    Notification: undefined,
    navigator: { userAgent: 'iPhone' },
    document: {
      visibilityState: 'visible',
      addEventListener(name, fn) { (docListeners[name] = docListeners[name] || []).push(fn); },
      querySelector(sel) { return sel === '.content-scroll' ? { prepend(b) { banners.push(b); } } : (sel.includes('.notif-banner') && banners.length ? banners[0] : null); },
      createElement() { return { className: '', innerHTML: '' }; }
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    firebase: { firestore: { FieldValue: { arrayUnion: v => ['union', v], serverTimestamp: () => 'SERVER_TS' } } },
    db: { collection: () => ({ doc: () => ({ collection: () => ({ doc: id => ({ set(data) { writes.push({ id, data }); return Promise.resolve(); } }) }) }) }) },
    roomId: 'ROOM1',
    getMyPlayerId: () => 'p1',
    showToast: m => toasts.push(m),
    navigate() {},
    S: { phase: 'draft', players: [{ id: 'p1' }, { id: 'p2' }] },
    URLSearchParams
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: '30-state.js#push-denied-recheck' });
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
  // The app goes to the background (or to Settings) and comes back: what iOS tells the page.
  const toFront = async (state = 'visible') => {
    ctx.document.visibilityState = state;
    for (const fn of docListeners.visibilitychange || []) fn();
    await settle();
  };
  return { ctx, plugin, writes, toasts, banners, settle, toFront, run: expr => vm.runInContext(expr, ctx) };
}

test('blocked, then switched on in Settings: back in the app the phone is registered and says so', async () => {
  const { run, plugin, toasts, writes, toFront, settle } = sandbox('denied');
  await run('requestNotificationPermission()');
  assert.deepEqual(toasts, ['Notifications blocked. You can enable them in Settings.']);
  plugin.calls.length = 0;
  plugin.perm = 'granted'; // the person followed the toast
  await toFront();
  assert.deepEqual(plugin.calls, ['check', 'register', 'clear']); // iOS is not asked to show its question again
  assert.equal(toasts.length, 1, 'not before the phone has its address');
  plugin.fire('registration', { value: 'fcm-native-9' });
  await settle();
  assert.equal(toasts[1], 'Notifications enabled!');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, 'p1');
  await toFront(); // and the next return is quiet
  assert.equal(toasts.length, 2);
  assert.ok(!plugin.calls.slice(3).includes('register'));
});

test('blocked and still blocked: one look per return, nothing registered, no second toast, no banner', async () => {
  const { run, plugin, toasts, banners, toFront, settle } = sandbox('denied');
  await run('requestNotificationPermission()');
  plugin.calls.length = 0;
  await toFront();
  assert.deepEqual(plugin.calls, ['check']);
  assert.equal(toasts.length, 1);
  run('showNotificationPrompt()'); await settle();
  assert.equal(banners.length, 0);
});

test('never asked: coming back to the front asks the plugin nothing', async () => {
  const { plugin, toasts, toFront } = sandbox('prompt');
  await toFront();
  assert.deepEqual(plugin.calls, []);
  assert.deepEqual(toasts, []);
});

test('the banner is up and unanswered: coming back to the front leaves it alone', async () => {
  const { run, plugin, toasts, banners, toFront, settle } = sandbox('prompt');
  run('showNotificationPrompt()'); await settle();
  assert.equal(banners.length, 1);
  plugin.calls.length = 0;
  await toFront();
  assert.deepEqual(plugin.calls, []);
  assert.deepEqual(toasts, []);
});

test('already allowed: coming back only clears the notification list, as before', async () => {
  const { run, plugin, toasts, toFront } = sandbox('granted');
  await run('initNativePush({ prompt: false })');
  plugin.calls.length = 0;
  await toFront();
  assert.deepEqual(plugin.calls, ['clear']);
  assert.deepEqual(toasts, []);
});

test('going to the background does nothing', async () => {
  const { run, plugin, toasts, toFront } = sandbox('denied');
  await run('requestNotificationPermission()');
  plugin.calls.length = 0;
  plugin.perm = 'granted';
  await toFront('hidden');
  assert.deepEqual(plugin.calls, []);
  assert.equal(toasts.length, 1);
});

test('switched on in Settings, but the phone gets no address: it is told so, not "enabled"', async () => {
  const { run, plugin, toasts, writes, toFront, settle } = sandbox('denied');
  await run('requestNotificationPermission()');
  plugin.perm = 'granted';
  await toFront();
  assert.equal(toasts.length, 1, 'nothing yet');
  plugin.fire('registrationError', { error: 'no connection' });
  await settle();
  assert.equal(toasts.length, 2);
  assert.match(toasts[1], /could not sign up/);
  assert.equal(writes.length, 0);
});

test('still blocked, back in the app: nothing is said, also when an address event turns up', async () => {
  const { run, plugin, toasts, toFront, settle } = sandbox('denied');
  await run('requestNotificationPermission()');
  await toFront();
  plugin.fire('registration', { value: 'fcm-native-stray' });
  plugin.fire('registrationError', { error: 'x' });
  await settle();
  assert.deepEqual(toasts, ['Notifications blocked. You can enable them in Settings.']);
  assert.ok(!plugin.calls.includes('register'));
});
