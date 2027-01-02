const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* iOS app: a notification tapped while the app was closed starts the app in the lobby. The listeners for such a tap
 * were only attached once a room was on screen with a player claimed, so the tap did nothing until the person had
 * found the room by hand. They are attached at load now. Same slice of 30-state.js as native-push.test.js; the fake
 * plugin keeps a tap made before anybody listens and hands it to the first listener, as the real one does. */
function sandbox({ native = true, withPlugin = true, roomId = null, pendingTap = null } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const a = src.indexOf('let _fcmRegistered'), b = src.indexOf('/* ── Badge API ── */', a);
  assert.ok(a > 0 && b > a);
  const plugin = withPlugin ? {
    calls: [], listeners: {},
    addListener(name, fn) {
      (this.listeners[name] = this.listeners[name] || []).push(fn);
      if (name === 'pushNotificationActionPerformed' && pendingTap) { const t = pendingTap; pendingTap = null; Promise.resolve().then(() => fn(t)); }
      return { remove() {} };
    },
    async checkPermissions() { this.calls.push('check'); return { receive: 'prompt' }; },
    async requestPermissions() { this.calls.push('request'); return { receive: 'granted' }; },
    async register() { this.calls.push('register'); },
    async removeAllDeliveredNotifications() { this.calls.push('clear'); }
  } : null;
  const navs = [], writes = [];
  const ctx = {
    console: { warn() {} },
    window: { Capacitor: plugin ? { Plugins: { PushNotifications: plugin } } : undefined, location: { pathname: '/index.html', href: '' } },
    isNativeShell: native, Notification: undefined, navigator: { userAgent: 'iPhone' },
    document: { visibilityState: 'visible', addEventListener() {}, querySelector() { return null; }, createElement() { return {}; } },
    localStorage: { getItem() { return null; }, setItem() {} },
    firebase: { firestore: { FieldValue: { arrayUnion: v => v, serverTimestamp: () => 'TS' } } },
    db: { collection: () => ({ doc: () => ({ collection: () => ({ doc: id => ({ set(d) { writes.push({ id, d }); return Promise.resolve(); } }) }) }) }) },
    roomId, getMyPlayerId: () => (roomId ? 'p1' : null), showToast() {},
    navigate: p => { navs.push(p); ctx.S.phase = p; }, S: { phase: 'draft' }, URLSearchParams
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(a, b), ctx, { filename: '30-state.js#push-tap' });
  const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
  return { ctx, plugin, navs, writes, settle };
}
const tap = url => ({ notification: { data: { url } } });

test('app started from the lobby by a tapped notification: the tap is taken at load and the app goes into that room and tab', async () => {
  const { ctx, plugin, settle } = sandbox({ pendingTap: tap('/madness/?room=pool7&tab=draft') });
  await settle();
  assert.ok(plugin.listeners.pushNotificationActionPerformed, 'listening without a room on screen');
  assert.equal(ctx.window.location.href, '/index.html?room=POOL7&tab=draft');
});

test('listening from the start asks iOS for nothing and registers nothing', async () => {
  const { plugin, writes, settle } = sandbox();
  await settle();
  assert.deepEqual(plugin.calls, [], 'no permission check, no prompt, no register');
  assert.deepEqual(writes, []);
});

test('the same room is already open (a reload inside the app): the tap only changes the tab', async () => {
  const { ctx, navs, settle } = sandbox({ roomId: 'POOL7', pendingTap: tap('/madness/?room=POOL7&tab=live') });
  await settle();
  assert.equal(ctx.window.location.href, '');
  assert.deepEqual(navs, ['live']);
});

test('plain web, or a shell without the plugin: nothing happens at load', async () => {
  let r = sandbox({ native: false });
  await r.settle();
  assert.deepEqual(Object.keys(r.plugin.listeners), []);
  r = sandbox({ withPlugin: false });
  await r.settle();
  assert.equal(vm.runInContext('listenForPushTapsAtStart()', r.ctx), false);
});

test('the later call from a room does not attach the listeners a second time', async () => {
  const { ctx, plugin, settle } = sandbox();
  await settle();
  await vm.runInContext('initNativePush({ prompt: false })', ctx);
  assert.equal(plugin.listeners.pushNotificationActionPerformed.length, 1);
  assert.equal(plugin.listeners.registration.length, 1);
});
