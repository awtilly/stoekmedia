// Lines of js/30-state.js (push notifications, app badge, online / offline) that could be changed
// without any test noticing. 30-state.js initialises Firebase at top level, so the part from
// `let _fcmRegistered` to the end of the file is run in its own context with stand-ins for the
// browser, Firebase and the Capacitor push plugin.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakePlugin(receive, opts) {
  const plugin = {
    calls: [],
    listeners: {},
    perm: receive,
    addListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); return { remove() {} }; },
    async checkPermissions() { this.calls.push('check'); if (opts && opts.checkThrows) throw new Error('plugin down'); return { receive: this.perm }; },
    async requestPermissions() { this.calls.push('request'); this.perm = this.perm === 'denied' ? 'denied' : 'granted'; return { receive: this.perm }; },
    async register() { this.calls.push('register'); },
    async removeAllDeliveredNotifications() { this.calls.push('clear'); },
    fire(name, payload) { for (const fn of this.listeners[name] || []) fn(payload); }
  };
  if (opts && opts.noClear) delete plugin.removeAllDeliveredNotifications;
  return plugin;
}

/* opts: native (inside the iOS app), receive (the plugin's permission), permission (the browser's
 * Notification.permission, or null for a browser without Notification), ios, standalone ('media' | 'nav' | null),
 * badge (navigator.setAppBadge exists), ask (what Notification.requestPermission answers). */
function sandbox(opts) {
  const o = Object.assign({ native: false, receive: 'prompt', permission: null, ios: false, standalone: null, badge: true, ask: 'granted' }, opts || {});
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const a = src.indexOf('let _fcmRegistered');
  assert.ok(a > 0, 'could not locate `let _fcmRegistered` in 30-state.js');
  const plugin = o.native && !o.noPlugin ? fakePlugin(o.receive, o.plugin) : null;
  const log = { writes: [], toasts: [], banners: [], overlays: [], navs: [], warns: [], badge: [], renders: 0, pluginLooks: 0, messagingCalls: 0, tokenAsked: [], onMessage: null, asked: 0 };
  const docHandlers = {}, winHandlers = {};
  const NotificationStub = o.permission === null ? undefined : {
    permission: o.permission,
    async requestPermission() { log.asked++; NotificationStub.permission = o.ask; return o.ask; }
  };
  const window = {
    Capacitor: plugin ? { Plugins: { PushNotifications: plugin } } : undefined,
    location: { pathname: '/index.html', href: '' },
    matchMedia: () => ({ matches: o.standalone === 'media' }),
    addEventListener(name, fn) { winHandlers[name] = fn; }
  };
  if (NotificationStub) window.Notification = NotificationStub;
  if (o.noPlugin) {
    // an app build without the push plugin: count how often the app looks for it, and stop a runaway loop
    Object.defineProperty(window, 'Capacitor', { get() { if (++log.pluginLooks > 20) throw new Error('looked for the plugin over 20 times'); return { Plugins: {} }; } });
  }
  const navigator = { userAgent: 'x', onLine: true, standalone: o.standalone === 'nav', serviceWorker: { ready: Promise.resolve('SW_REG') } };
  if (o.badge) {
    navigator.setAppBadge = (n) => { log.badge.push(['set', n]); return Promise.resolve(); };
    navigator.clearAppBadge = () => { log.badge.push(['clear']); return Promise.resolve(); };
  }
  const ctx = {
    console: { warn(...args) { log.warns.push(args); } },
    window, navigator,
    isNativeShell: o.native,
    APP_NAME: 'Madness',
    VAPID_KEY: 'VAPID',
    isIOSDevice: () => o.ios,
    document: {
      visibilityState: 'visible',
      body: { appendChild(el) { log.overlays.push(el); } },
      addEventListener(name, fn) { docHandlers[name] = fn; },
      removeEventListener() {},
      getElementById() { return null; },
      querySelector(sel) {
        if (sel === '.content-scroll') return { prepend(b) { log.banners.push(b); } };
        if (sel.includes('.notif-banner')) return log.banners[0] || log.overlays[0] || null;
        return null;
      },
      createElement() { return { className: '', innerHTML: '' }; }
    },
    localStorage: { getItem() { return null; }, setItem() {} },
    firebase: {
      firestore: { FieldValue: { arrayUnion: v => ['union', v], serverTimestamp: () => 'SERVER_TS' } },
      messaging() {
        log.messagingCalls++;
        return {
          onMessage(fn) { log.onMessage = fn; },
          async getToken(arg) { log.tokenAsked.push(arg); return 'WEB_TOKEN'; }
        };
      }
    },
    db: { collection: () => ({ doc: () => ({ collection: () => ({ doc: id => ({ set(data, how) { log.writes.push({ id, data, how }); return Promise.resolve(); } }) }) }) }) },
    getMyPlayerId: () => ctx.myId,
    myId: 'p1',
    showToast: m => log.toasts.push(m),
    navigate: p => { log.navs.push(p); ctx.S.phase = p; },
    render: () => { log.renders++; },
    warmupAudio() {},
    S: { phase: 'draft', players: [{ id: 'p1', name: 'Ann' }], ds: { order: ['p1', 'p2'], cp: 0, started: true, complete: false } },
    URLSearchParams, Promise, Date
  };
  if (NotificationStub) ctx.Notification = NotificationStub;
  vm.createContext(ctx);
  vm.runInContext(src.slice(a), ctx, { filename: '30-state.js#push' });
  const run = expr => vm.runInContext(expr, ctx);
  run("roomId = 'ROOM1'");
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
  return { ctx, plugin, log, run, settle, docHandlers, winHandlers };
}

test('writeFcmToken says whether it wrote, and adds to the token document instead of replacing it', () => {
  const { run, log } = sandbox();
  assert.equal(run("writeFcmToken('')"), false, 'no token');
  assert.equal(run("writeFcmToken('T1')"), true, 'first time for this room, player and token');
  assert.equal(run("writeFcmToken('T1')"), false, 'the same again');
  assert.equal(log.writes.length, 1);
  assert.equal(log.writes[0].how.merge, true);
  run('roomId = null');
  assert.equal(run("writeFcmToken('T2')"), false, 'no room open');
  assert.equal(log.writes.length, 1);
});

test('initFCM asks for a token only with permission granted, and never inside the iOS app', async () => {
  for (const permission of ['default', 'denied']) {
    const s = sandbox({ permission });
    const before = s.log.messagingCalls;
    await s.run('initFCM()');
    assert.equal(s.log.messagingCalls, before, 'permission ' + permission);
    assert.equal(s.log.writes.length, 0);
    assert.equal(s.log.warns.length, 0);
  }
  const web = sandbox({ permission: 'granted' });
  await web.run('initFCM()');
  assert.equal(web.log.tokenAsked.length, 1);
  assert.equal(web.log.tokenAsked[0].serviceWorkerRegistration, 'SW_REG');
  assert.deepEqual(web.log.writes.map(w => w.id), ['p1']);

  const shell = sandbox({ permission: 'granted', native: true, receive: 'granted' });
  await shell.run('initFCM()');
  assert.equal(shell.log.tokenAsked.length, 0, 'inside the app the service worker never answers: do not wait for it');
});

test('a push arriving with the website open is shown as "title: body", with the app name for a missing title', () => {
  const { log } = sandbox({ permission: 'granted' });
  assert.equal(typeof log.onMessage, 'function');
  log.onMessage({ data: { title: 'Game Final', body: 'Duke 70, UNC 68' } });
  log.onMessage({ data: { body: 'only a body' } });
  log.onMessage({});
  assert.deepEqual(log.toasts, ['Game Final: Duke 70, UNC 68', 'Madness: only a body', 'Madness: ']);
});

test('the iOS app listens to the plugin once, however often push is set up', async () => {
  const { run, plugin, settle } = sandbox({ native: true, receive: 'granted' });
  await run('initNativePush({ prompt: false })');
  await run('initNativePush({ prompt: false })');
  await run('initNativePush({ prompt: true })');
  await settle();
  for (const name of ['registration', 'registrationError', 'pushNotificationReceived', 'pushNotificationActionPerformed']) {
    assert.equal(plugin.listeners[name].length, 1, name);
  }
});

test('a failed registration is logged with its reason, whatever shape the plugin reports it in', async () => {
  const { run, plugin, log } = sandbox({ native: true, receive: 'granted' });
  await run('initNativePush({ prompt: false })');
  log.warns.length = 0;
  plugin.fire('registrationError', { error: 'no APNs entitlement' });
  plugin.fire('registrationError', 'plain text');
  plugin.fire('registrationError', undefined);
  assert.deepEqual(log.warns.map(w => w[1]), ['no APNs entitlement', 'plain text', undefined]);
});

test('a push arriving with the iOS app open shows what it has: title and body, one of them, or nothing', async () => {
  const { run, plugin, log } = sandbox({ native: true, receive: 'granted' });
  await run('initNativePush({ prompt: false })');
  plugin.fire('pushNotificationReceived', { title: 'Your turn', body: 'Pick 12' });
  plugin.fire('pushNotificationReceived', { title: 'Title only' });
  plugin.fire('pushNotificationReceived', { body: 'Body only' });
  plugin.fire('pushNotificationReceived', { data: { title: 'From data', body: 'both' } });
  plugin.fire('pushNotificationReceived', {});
  plugin.fire('pushNotificationReceived', undefined);
  assert.deepEqual(log.toasts, ['Your turn: Pick 12', 'Title only', 'Body only', 'From data: both']);
});

test('a notification link that is only a query string opens its tab', () => {
  const { run, log } = sandbox({ native: true, receive: 'granted' });
  run("openPushTarget('?room=ROOM1&tab=live')");
  assert.deepEqual(log.navs, ['live']);
  run("openPushTarget('no question mark')");
  assert.deepEqual(log.navs, ['live']);
});

test('the notification list is cleared only once push is registered, and only if the plugin can', async () => {
  const s = sandbox({ native: true, receive: 'prompt' });
  s.run('clearDeliveredNotifications()');
  assert.equal(s.plugin.calls.includes('clear'), false, 'not registered yet');

  const old = sandbox({ native: true, receive: 'granted', plugin: { noClear: true } });
  await old.run('initNativePush({ prompt: false })');
  assert.doesNotThrow(() => old.run('clearDeliveredNotifications()'));

  const web = sandbox();
  assert.doesNotThrow(() => web.run('clearDeliveredNotifications()'));
});

test('coming back to the app clears the notification list; going to the background does not', async () => {
  const { run, plugin, ctx, docHandlers, settle } = sandbox({ native: true, receive: 'granted' });
  await run('initNativePush({ prompt: false })');
  await settle();
  const count = () => plugin.calls.filter(c => c === 'clear').length;
  const before = count();
  ctx.document.visibilityState = 'hidden';
  docHandlers.visibilitychange();
  assert.equal(count(), before, 'hidden');
  ctx.document.visibilityState = 'visible';
  docHandlers.visibilitychange();
  assert.equal(count(), before + 1, 'visible');
});

test('the app badge is set to 1 on your turn of a running draft and cleared otherwise', () => {
  const cases = [
    ['my turn', { order: ['p1', 'p2'], cp: 0, started: true, complete: false }, [['set', 1]]],
    ['another player\'s turn', { order: ['p1', 'p2'], cp: 1, started: true, complete: false }, [['clear']]],
    ['draft not started', { order: ['p1', 'p2'], cp: 0, started: false, complete: false }, [['clear']]],
    ['draft finished', { order: ['p1', 'p2'], cp: 0, started: true, complete: true }, [['clear']]],
    ['not started, not my turn', { order: ['p2', 'p1'], cp: 0, started: false, complete: false }, [['clear']]],
    ['finished, not my turn', { order: ['p2', 'p1'], cp: 0, started: true, complete: true }, [['clear']]],
    ['no draft state', undefined, [['clear']]]
  ];
  for (const [name, ds, want] of cases) {
    const { run, ctx, log } = sandbox();
    ctx.S.ds = ds;
    run('updateAppBadge()');
    assert.deepEqual(log.badge, want, name);
  }
  const none = sandbox({ badge: false });
  assert.doesNotThrow(() => none.run('updateAppBadge()'));
  assert.deepEqual(none.log.badge, []);
});

test('the website asks about notifications only while the browser has not been answered', () => {
  for (const permission of ['granted', 'denied']) {
    const s = sandbox({ permission });
    s.run('showNotificationPrompt()');
    assert.equal(s.log.banners.length + s.log.overlays.length, 0, permission);
  }
  const s = sandbox({ permission: 'default' });
  s.run('showNotificationPrompt()');
  s.run('showNotificationPrompt()');
  assert.equal(s.log.banners.length, 1, 'one banner, not one per redraw');
  assert.equal(s.log.overlays.length, 0);
});

// The card of the third case can only come up where an iPhone browser tab offers Notification at all.
test('an iPhone or iPad opened from the Home Screen gets the banner; a browser tab there gets the Home Screen card', () => {
  for (const standalone of ['media', 'nav']) {
    const s = sandbox({ permission: 'default', ios: true, standalone });
    s.run('showNotificationPrompt()');
    assert.equal(s.log.banners.length, 1, 'standalone by ' + standalone);
    assert.equal(s.log.overlays.length, 0, 'standalone by ' + standalone);
  }
  const tab = sandbox({ permission: 'default', ios: true, standalone: null });
  tab.run('showNotificationPrompt()');
  assert.equal(tab.log.banners.length, 0);
  assert.equal(tab.log.overlays.length, 1);
  assert.match(tab.log.overlays[0].innerHTML, /Home Screen/);

  const android = sandbox({ permission: 'default', ios: false, standalone: null });
  android.run('showNotificationPrompt()');
  assert.equal(android.log.banners.length, 1);
  assert.equal(android.log.overlays.length, 0);
});

test('inside the iOS app a redraw with permission granted does not ask the plugin again', async () => {
  const { run, plugin, settle } = sandbox({ native: true, receive: 'granted' });
  run('showNotificationPrompt()');
  await settle();
  const checks = plugin.calls.filter(c => c === 'check').length;
  run('showNotificationPrompt()');
  run('showNotificationPrompt()');
  await settle();
  assert.equal(plugin.calls.filter(c => c === 'check').length, checks);
  assert.equal(plugin.calls.includes('request'), false, 'a redraw never brings up the iOS question');
});

test('inside an iOS app build without the push plugin a redraw looks for it once and gives up', async () => {
  const { run, log, settle } = sandbox({ native: true, noPlugin: true });
  await settle();
  const before = log.pluginLooks;
  run('showNotificationPrompt()');
  await settle();
  assert.equal(log.pluginLooks, before + 1, 'no second look without a redraw');
  assert.equal(log.banners.length, 0);
});

test('"Enable" on the website: granted registers and says so, denied says where to change it, closed says nothing', async () => {
  const yes = sandbox({ permission: 'default', ask: 'granted' });
  await yes.run('requestNotificationPermission()');
  assert.equal(yes.log.asked, 1);
  assert.deepEqual(yes.log.toasts, ['Notifications enabled!']);
  assert.deepEqual(yes.log.writes.map(w => w.id), ['p1']);
  assert.deepEqual(yes.log.badge, [['set', 1]]);

  const no = sandbox({ permission: 'default', ask: 'denied' });
  await no.run('requestNotificationPermission()');
  assert.deepEqual(no.log.toasts, ['Notifications blocked. You can enable them in browser settings.']);
  assert.equal(no.log.writes.length, 0);

  const closed = sandbox({ permission: 'default', ask: 'default' });
  await closed.run('requestNotificationPermission()');
  assert.deepEqual(closed.log.toasts, []);
  assert.equal(closed.log.writes.length, 0);
});

test('"Enable" inside the iOS app: a plugin that fails counts as blocked, not as enabled', async () => {
  const { run, log } = sandbox({ native: true, receive: 'prompt', plugin: { checkThrows: true } });
  await run('requestNotificationPermission()');
  assert.deepEqual(log.toasts, ['Notifications blocked. You can enable them in Settings.']);
});

test('losing and regaining the connection is remembered, redrawn and said', () => {
  const { run, log, winHandlers } = sandbox();
  assert.equal(run('isOnline'), true);
  winHandlers.offline();
  assert.equal(run('isOnline'), false);
  assert.deepEqual(log.toasts, ['You are offline']);
  assert.equal(log.renders, 1);
  winHandlers.online();
  assert.equal(run('isOnline'), true);
  assert.deepEqual(log.toasts, ['You are offline', 'Back online']);
  assert.equal(log.renders, 2);
});
