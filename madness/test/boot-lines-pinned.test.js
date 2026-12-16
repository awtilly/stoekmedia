// Lines of js/90-boot.js (what the app does when it starts, invite links opened by the iOS app, the
// service worker's "new version" banner, the install banner) that could be changed without any test
// noticing. The whole boot script is run against stand-ins that record what it calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DAY = 86400 * 1000;

function boot(opts) {
  const o = Object.assign({
    search: '', recent: [{ code: 'ROOM1' }], phase: 'draft', shellUp: true, loaded: null,
    native: false, launch: undefined, session: {}, ios: false, media: false, navStandalone: undefined,
    sw: true, controller: {}, installing: undefined, stored: null, storageThrows: false, width: 375, bottomNav: null
  }, opts || {});
  const log = { calls: [], keys: [], replaced: [], toasts: [], timers: [], registered: [], appListeners: {}, swListeners: {}, newSwListeners: {} };
  const els = {}, winHandlers = {};
  const location = { search: o.search, href: 'https://example.test/madness/' + o.search, toString() { return this.href; } };
  const appPlugin = {
    addListener(name, fn) { log.appListeners[name] = fn; },
    getLaunchUrl: () => Promise.resolve(o.launch)
  };
  const newSW = o.installing === null ? null : { state: 'installing', addEventListener(name, fn) { log.newSwListeners[name] = fn; } };
  const reg = { installing: newSW, addEventListener(name, fn) { log.swListeners[name] = fn; } };
  const nav = { standalone: o.navStandalone };
  if (o.sw) nav.serviceWorker = { controller: o.controller, register(file) { log.registered.push(file); return Promise.resolve(reg); } };
  const S = { phase: o.phase, bracket: { South: ['kept'] }, bracketRegion: 'East', games: ['kept'] };
  const sandbox = {
    window: {
      location, navigator: nav, innerWidth: o.width,
      history: { replaceState(a, b, url) { log.replaced.push(String(url)); } },
      addEventListener(name, fn) { winHandlers[name] = fn; },
      matchMedia: () => ({ matches: o.media }),
      Capacitor: o.native ? { Plugins: { App: appPlugin } } : undefined
    },
    navigator: nav,
    document: {
      getElementById: id => els[id] || (id === 'c' && o.shellUp ? {} : null),
      querySelector: sel => (sel === '.bottom-nav' ? o.bottomNav : null),
      createElement: () => { const el = { style: {}, id: '', innerHTML: '', remove() { delete els[el.id]; } }; return el; },
      body: { appendChild(el) { els[el.id] = el; } }
    },
    URLSearchParams, URL, Array, Date, Promise, String, Number, encodeURIComponent,
    setTimeout: (fn, ms) => { log.timers.push([fn, ms]); return 0; },
    console: { warn() {} },
    S,
    roomId: null,
    sanitizeRoomCode: raw => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, ''),
    getRecentRooms: () => o.recent,
    loadState() { log.calls.push('loadState'); if (o.loaded) o.loaded(sandbox.S); },
    syncGames() {}, checkAdminSession() {},
    connectToRoom(code) { log.calls.push('connect:' + code); },
    render() { log.calls.push('render'); },
    renderLobby() { log.calls.push('lobby'); },
    startLiveRefresh() { log.calls.push('startLive'); },
    showToast: m => log.toasts.push(m),
    isIOSDevice: () => o.ios,
    isNativeShell: o.native,
    rememberJoinKey(code, key) { log.keys.push([code, key]); },
    sessionStorage: { getItem: k => (k in o.session ? o.session[k] : null), setItem(k, v) { o.session[k] = String(v); } },
    localStorage: {
      getItem() { if (o.storageThrows) throw new Error('storage refused'); return o.stored; },
      setItem(k, v) { o.stored = String(v); }
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', '90-boot.js'), 'utf8'), sandbox, { filename: '90-boot.js' });
  const run = expr => vm.runInContext(expr, sandbox);
  const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
  return { sandbox, log, els, winHandlers, location, run, settle, o };
}

test('an invite link\'s code is kept for its room and taken out of the address; a code without a room is ignored', () => {
  const invite = boot({ search: '?room=abc1&key=K9' });
  assert.deepEqual(invite.log.keys, [['ABC1', 'K9']]);
  assert.ok(invite.log.replaced.length >= 1);
  assert.ok(invite.log.replaced.every(u => !u.includes('key=')), invite.log.replaced.join(' '));

  const noRoom = boot({ search: '?key=K9', recent: [] });
  assert.deepEqual(noRoom.log.keys, []);
  assert.deepEqual(noRoom.log.calls, ['lobby']);

  const noKey = boot({ search: '?room=ABC1' });
  assert.deepEqual(noKey.log.keys, []);
  assert.deepEqual(noKey.log.replaced, [], 'a plain room link leaves the address alone');
});

test('a link that names a room opens that room, not the most recent one; no room and no tab is the lobby', () => {
  const named = boot({ search: '?room=ROOM2&tab=live' });
  assert.ok(named.log.calls.includes('connect:ROOM2'));
  assert.equal(named.log.calls.includes('connect:ROOM1'), false);

  const plain = boot({ search: '' });
  assert.deepEqual(plain.log.calls, ['lobby'], 'a recent room is not opened by itself');
});

test('a home-screen shortcut puts the room it opened into the address', () => {
  const s = boot({ search: '?tab=bracket' });
  assert.ok(s.log.calls.includes('connect:ROOM1'));
  assert.ok(s.log.replaced.some(u => u.includes('room=ROOM1')), s.log.replaced.join(' '));
});

test('what the saved pool has is kept at start; a missing region choice and a missing games list are filled in', () => {
  const kept = boot({ search: '?room=ROOM1' });
  assert.equal(kept.sandbox.S.bracket.South[0], 'kept');
  assert.equal(kept.sandbox.S.bracketRegion, 'East');
  assert.equal(kept.sandbox.S.games[0], 'kept');

  const bare = boot({ search: '?room=ROOM1', loaded: S => { delete S.bracketRegion; delete S.games; } });
  assert.equal(bare.sandbox.S.bracketRegion, 'South');
  assert.equal(bare.sandbox.S.games.length, 0);
});

test('only the four tabs a link may name are opened by it', () => {
  for (const tab of ['live', 'bracket', 'leaderboard', 'draft']) {
    assert.equal(boot({ search: '?room=ROOM1&tab=' + tab, phase: 'settings' }).sandbox.S.phase, tab);
  }
  assert.equal(boot({ search: '?room=ROOM1&tab=admin', phase: 'draft' }).sandbox.S.phase, 'draft');
  assert.equal(boot({ search: '?room=ROOM1', phase: 'bracket' }).sandbox.S.phase, 'bracket');
});

test('a shortcut on a phone that knows no room: Scores shows the scores page, any other tab the lobby', () => {
  const live = boot({ search: '?tab=live', recent: [] });
  assert.deepEqual(live.log.calls, ['loadState', 'render', 'startLive']);
  assert.equal(live.sandbox.S.phase, 'live');
  const other = boot({ search: '?tab=bracket', recent: [] });
  assert.deepEqual(other.log.calls, ['lobby']);
});

test('an invite link handed over by the iOS app: same room redraws, another room opens it, junk does nothing', () => {
  const s = boot({ search: '?room=ROOM1' });
  const before = s.log.calls.length;
  s.run("openInviteUrl('not a link')");
  s.run("openInviteUrl('https://stoekmedia.com/madness/')");
  assert.equal(s.log.calls.length, before);
  assert.deepEqual(s.log.keys, []);

  const href = s.location.href;
  s.run("openInviteUrl('https://stoekmedia.com/madness/?room=room1&key=K1')");
  assert.deepEqual(s.log.keys, [['ROOM1', 'K1']]);
  assert.equal(s.log.calls.length, before + 1);
  assert.equal(s.log.calls[before], 'render');
  assert.equal(s.location.href, href, 'the room on screen is not reloaded');

  s.run("openInviteUrl('https://stoekmedia.com/madness/?room=other9&key=K2')");
  assert.equal(s.location.href, './?room=OTHER9');
  assert.equal(s.log.calls.length, before + 1, 'no redraw of the old room');
});

test('the iOS app acts on the link it was started with once, and on a link opened later each time', async () => {
  const url = 'https://stoekmedia.com/madness/?room=LNCH1';
  const first = boot({ native: true, launch: { url }, search: '' });
  await first.settle();
  assert.equal(first.o.session.mm4_launch_url, url);
  assert.equal(first.location.href, './?room=LNCH1');

  const again = boot({ native: true, launch: { url }, session: { mm4_launch_url: url }, search: '?room=LNCH1' });
  const href = again.location.href;
  const calls = again.log.calls.length;
  await again.settle();
  assert.equal(again.location.href, href);
  assert.equal(again.log.calls.length, calls, 'no second redraw for the same launch link');

  for (const launch of [null, undefined, {}]) {
    const none = boot({ native: true, launch, search: '' });
    await none.settle();
    assert.equal('mm4_launch_url' in none.o.session, false);
    assert.equal(none.location.href, 'https://example.test/madness/');
  }

  const later = boot({ native: true, search: '' });
  later.log.appListeners.appUrlOpen({ url: 'https://stoekmedia.com/madness/?room=LATER1' });
  assert.equal(later.location.href, './?room=LATER1');
  assert.doesNotThrow(() => later.log.appListeners.appUrlOpen(undefined));
});

test('the service worker is registered on the website and not inside the iOS app', () => {
  assert.deepEqual(boot().log.registered, ['sw.js']);
  assert.deepEqual(boot({ native: true }).log.registered, []);
  assert.doesNotThrow(() => boot({ sw: false }));
});

test('the update banner: activated with an old worker in charge shows it; a first install does not', async () => {
  const states = async (controller, state) => {
    const s = boot({ controller });
    await s.settle();
    // hand the app a worker whose state the test controls
    const reg = await s.sandbox.navigator.serviceWorker.register('again');
    reg.installing.state = state;
    s.log.swListeners.updatefound();
    s.log.newSwListeners.statechange();
    return 'update-banner' in s.els;
  };
  assert.equal(await states({}, 'activated'), true);
  assert.equal(await states({}, 'installed'), false);
  assert.equal(await states(null, 'activated'), false, 'first visit: nothing to refresh');

  const none = boot({ installing: null });
  await none.settle();
  assert.doesNotThrow(() => none.log.swListeners.updatefound());

  const twice = boot();
  twice.run('showUpdateBanner()');
  const el = twice.els['update-banner'];
  twice.run('showUpdateBanner()');
  assert.equal(twice.els['update-banner'], el);
});

test('the app counts as installed inside the iOS app, from the Home Screen, or by the display mode', () => {
  assert.equal(boot().run('isStandalone()'), false);
  assert.equal(boot({ media: true }).run('isStandalone()'), true);
  assert.equal(boot({ navStandalone: true }).run('isStandalone()'), true);
  assert.equal(boot({ native: true }).run('isStandalone()'), true);
});

test('the install banner stays away for 14 days after it was closed, and shows if storage cannot be read', () => {
  const shown = o => { const s = boot(o); s.run('showInstallBanner()'); return 'install-banner' in s.els; };
  assert.equal(shown({}), true, 'never closed');
  assert.equal(shown({ stored: String(Date.now() - 60 * 1000) }), false, 'closed a minute ago');
  assert.equal(shown({ stored: String(Date.now() - (14 * DAY - 5000)) }), false, 'closed just under 14 days ago');
  assert.equal(shown({ stored: String(Date.now() - (14 * DAY + 5000)) }), true, 'closed just over 14 days ago');
  assert.equal(shown({ storageThrows: true }), true);
  assert.equal(shown({ media: true }), false, 'already installed');
});

test('closing the install banner with its button is remembered; the Install button is for non-iPhones', () => {
  const s = boot();
  s.run('showInstallBanner()');
  assert.match(s.els['install-banner'].innerHTML, /installApp\(\)/);
  s.run('dismissInstallBanner(true)');
  assert.equal('install-banner' in s.els, false);
  assert.ok(Number(s.o.stored) > Date.now() - 60 * 1000);

  const quiet = boot();
  quiet.run('showInstallBanner()');
  quiet.run('dismissInstallBanner()');
  assert.equal(quiet.o.stored, null, 'taken away by the app itself: not remembered');

  const ios = boot({ ios: true });
  ios.run('showInstallBanner()');
  assert.doesNotMatch(ios.els['install-banner'].innerHTML, /installApp\(\)/);
});

test('the install banner sits above the tab bar on a phone-width screen', () => {
  const place = o => { const s = boot(o); s.run('showInstallBanner()'); return s.els['install-banner'].style; };
  const nav = { offsetHeight: 56 };
  assert.deepEqual({ ...place({ bottomNav: nav, width: 700 }) }, { bottom: '56px', paddingBottom: '14px' });
  assert.deepEqual({ ...place({ bottomNav: nav, width: 701 }) }, { bottom: '', paddingBottom: '' });
  assert.deepEqual({ ...place({ bottomNav: null, width: 375 }) }, { bottom: '', paddingBottom: '' });
  assert.doesNotThrow(() => boot({ bottomNav: nav }).run('repositionInstallBanner()'), 'no banner on screen');
});

test('"Install": nothing without the browser\'s offer; with it the banner goes and "App installed!" only if accepted', async () => {
  const none = boot();
  await none.run('installApp()');
  assert.deepEqual(none.log.toasts, []);

  for (const [outcome, toasts] of [['accepted', ['App installed!']], ['dismissed', []]]) {
    const s = boot();
    const offer = { prevented: 0, prompted: 0, preventDefault() { this.prevented++; }, prompt() { this.prompted++; }, userChoice: Promise.resolve({ outcome }) };
    s.winHandlers.beforeinstallprompt(offer);
    assert.equal(offer.prevented, 1);
    assert.equal('install-banner' in s.els, true);
    await s.run('installApp()');
    assert.equal(offer.prompted, 1);
    assert.equal('install-banner' in s.els, false);
    assert.deepEqual(s.log.toasts, toasts, outcome);
    await s.run('installApp()');
    assert.equal(offer.prompted, 1, 'the offer is used once');
  }

  const done = boot();
  done.run('showInstallBanner()');
  done.winHandlers.appinstalled();
  assert.equal('install-banner' in done.els, false);
  assert.deepEqual(done.log.toasts, ['App installed!']);
});

test('an iPhone in the browser gets the install banner by itself after two seconds; nobody else does', () => {
  const ios = boot({ ios: true });
  assert.equal(ios.log.timers.length, 1);
  assert.equal(ios.log.timers[0][1], 2000);
  ios.log.timers[0][0]();
  assert.equal('install-banner' in ios.els, true);

  assert.equal(boot({ ios: true, navStandalone: true }).log.timers.length, 0);
  assert.equal(boot({ ios: false }).log.timers.length, 0);
});
