const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/*
 * "Not now" on the "Get notified when it's your turn to draft?" banner was stored without a date and never cleared:
 * one tap on a phone switched the question off for every pool and every season, and the banner is the only place
 * the app asks. The answer now holds for two weeks. The notification-prompt slice of js/30-state.js runs here with a
 * localStorage that keeps what it is given and a clock the test moves.
 */
const DAY = 86400 * 1000;

function sandbox({ stored, native = false, permission = 'default', receive = 'prompt', ua = 'Android', standalone = false } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8');
  const a = src.indexOf('/* ── Notification Permission Prompt ── */');
  const b = src.indexOf('let roomId = null;', a);
  assert.ok(a > 0 && b > a, 'could not locate the notification-prompt block in 30-state.js');
  const store = {};
  if (stored !== undefined) store.mm4_notif_dismissed = stored;
  const banners = [], overlays = [];
  let now = 1e12;
  class FakeDate extends Date { static now() { return now; } }
  const ctx = {
    console: { warn() {} },
    Date: FakeDate,
    Number, String,
    isNativeShell: native,
    Notification: native ? undefined : { permission },
    window: { matchMedia: () => ({ matches: standalone }) },
    navigator: { userAgent: ua, standalone },
    isIOSDevice: () => /iPhone/.test(ua),
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    document: {
      body: { appendChild(el) { overlays.push(el); } },
      querySelector(sel) { return sel === '.content-scroll' ? { prepend(el) { banners.push(el); } } : null; },
      createElement() { return { className: '', innerHTML: '' }; }
    },
    // the shell's side of the prompt (defined in the slice before this one)
    _nativePushPerm: receive,
    initNativePush: async () => true,
    showToast() {}
  };
  ctx.window.Notification = ctx.Notification;
  vm.createContext(ctx);
  vm.runInContext(src.slice(a, b), ctx, { filename: '30-state.js#notif-not-now-expires' });
  return { ctx, store, banners, overlays, run: expr => vm.runInContext(expr, ctx), later: ms => { now += ms; } };
}

/* What the banner's "Not now" button does, taken from the banner the app built. */
function tapNotNow(s) {
  const html = s.banners[s.banners.length - 1].innerHTML;
  const m = /class="notif-btn-dismiss" onclick="([^"]*)"/.exec(html);
  assert.ok(m, 'the banner has a Not now button');
  s.run(m[1].replace(/this\.closest\([^)]*\)\.remove\(\);?/, ''));
}

test('"Not now" holds for two weeks, then the banner comes back', () => {
  const s = sandbox();
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
  tapNotNow(s);
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1, 'not asked again right away');
  s.later(13 * DAY);
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1, 'not asked again after 13 days');
  s.later(2 * DAY);
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 2, 'asked again after 15 days');
});

test('a "Not now" stored by an older version (no date) has run out: the phone is asked once more, and a new "Not now" holds', () => {
  const s = sandbox({ stored: '1' });
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
  tapNotNow(s);
  assert.ok(Number(s.store.mm4_notif_dismissed) > 1, 'the new answer carries its time');
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
});

test('what is stored still reads as "dismissed" to an older version of the page (any non-empty text)', () => {
  const s = sandbox();
  s.run('showNotificationPrompt()');
  tapNotNow(s);
  assert.ok(s.store.mm4_notif_dismissed, 'truthy');
  assert.match(s.store.mm4_notif_dismissed, /^\d+$/);
});

test('inside the iOS app the same two weeks apply', () => {
  const s = sandbox({ native: true, receive: 'prompt' });
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
  tapNotNow(s);
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
  s.later(15 * DAY);
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 2);
});

test('iOS Safari outside the home screen: "Got it" on the card holds for two weeks too', () => {
  const s = sandbox({ ua: 'iPhone' });
  s.run('showNotificationPrompt()');
  assert.equal(s.overlays.length, 1);
  const m = /<button onclick="([^"]*)">Got it<\/button>/.exec(s.overlays[0].innerHTML);
  assert.ok(m, 'the card has a Got it button');
  s.run(m[1].replace(/this\.closest\([^)]*\)\.remove\(\);?/, ''));
  s.run('showNotificationPrompt()');
  assert.equal(s.overlays.length, 1);
  s.later(15 * DAY);
  s.run('showNotificationPrompt()');
  assert.equal(s.overlays.length, 2);
});

test('permission already answered in the browser: no banner, whatever is stored', () => {
  for (const permission of ['granted', 'denied']) {
    const s = sandbox({ permission, stored: '1' });
    s.run('showNotificationPrompt()');
    assert.equal(s.banners.length, 0, permission);
  }
});

test('a phone that cannot store anything is asked, and "Not now" does not throw', () => {
  const s = sandbox();
  s.ctx.localStorage.getItem = () => { throw new Error('denied'); };
  s.ctx.localStorage.setItem = () => { throw new Error('denied'); };
  s.run('showNotificationPrompt()');
  assert.equal(s.banners.length, 1);
  tapNotNow(s);
});
