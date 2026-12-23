const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Share" on Standings tries three ways in turn: the app's own share sheet, the browser's share sheet, the
 * clipboard; and when even the clipboard refuses, the text is shown. A share sheet the user closes is not a
 * failure: nothing is copied behind their back. No test reached the fallbacks (found by listing the lines the whole
 * suite never runs). No app code changes with this file. */
let pagesLoaded = false;
function shareApp(nav, native) {
  const app = createApp();
  app.window = { addEventListener() {}, matchMedia() { return { matches: false }; } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.nativeShare = async () => !!native;
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  const t = { app, shared: [], copied: [] };
  const n = {};
  if (nav.share) { n.canShare = () => true; n.share = async data => { t.shared.push(data); if (nav.share !== 'ok') throw Object.assign(new Error(nav.share), { name: nav.share }); }; }
  n.clipboard = { writeText: async text => { if (nav.clipboard === 'refused') throw new Error('refused'); t.copied.push(text); } };
  t.realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: n, configurable: true, writable: true });
  t.done = () => { if (t.realNav) Object.defineProperty(globalThis, 'navigator', t.realNav); else delete globalThis.navigator; };
  return t;
}

test('Share: the app\'s own share sheet took it: nothing else is tried', async () => {
  const t = shareApp({ share: 'ok' }, true);
  try {
    await t.app.shareLeaderboard();
    assert.equal(t.shared.length, 0);
    assert.equal(t.copied.length, 0);
    assert.deepEqual(t.app.toasts, []);
  } finally { t.done(); }
});

test('Share: the browser\'s share sheet took it: nothing is copied and nothing is said', async () => {
  const t = shareApp({ share: 'ok' });
  try {
    await t.app.shareLeaderboard();
    assert.equal(t.shared.length, 1);
    assert.match(t.shared[0].text, /Leaderboard/);
    assert.equal(t.copied.length, 0);
    assert.deepEqual(t.app.toasts, []);
  } finally { t.done(); }
});

test('Share: the share sheet closed by the user is not a failure: nothing is copied', async () => {
  const t = shareApp({ share: 'AbortError' });
  try {
    await t.app.shareLeaderboard();
    assert.equal(t.shared.length, 1);
    assert.equal(t.copied.length, 0);
    assert.deepEqual(t.app.toasts, []);
  } finally { t.done(); }
});

test('Share: the share sheet failing for another reason falls back to the clipboard', async () => {
  const t = shareApp({ share: 'NotAllowedError' });
  try {
    await t.app.shareLeaderboard();
    assert.equal(t.copied.length, 1);
    assert.equal(t.copied[0], t.shared[0].text, 'the same text');
    assert.deepEqual(t.app.toasts, ['Leaderboard copied!']);
  } finally { t.done(); }
});

test('Share: no share sheet: the clipboard; and when that refuses too, the text is shown', async () => {
  const a = shareApp({});
  try {
    await a.app.shareLeaderboard();
    assert.equal(a.copied.length, 1);
    assert.deepEqual(a.app.toasts, ['Leaderboard copied!']);
  } finally { a.done(); }
  const b = shareApp({ clipboard: 'refused' });
  try {
    await b.app.shareLeaderboard();
    assert.equal(b.app.toasts.length, 1);
    assert.match(b.app.toasts[0], /Leaderboard\n/);
  } finally { b.done(); }
});

/* The invite link ("Invite Players") goes the same three ways; what is copied or shown is the link itself. */
function inviteApp(nav, native) {
  const t = shareApp(nav, native);
  t.app.roomId = 'POOL';
  t.app.S.joinKey = 'K7Q2';
  return t;
}

test('Invite link: the share sheet gets the link, the room and the invite code; nothing is copied', async () => {
  const t = inviteApp({ share: 'ok' });
  try {
    await t.app.shareRoomLink();
    assert.equal(t.shared.length, 1);
    assert.match(t.shared[0].url, /POOL/);
    assert.match(t.shared[0].url, /K7Q2/);
    assert.match(t.shared[0].text, /Room POOL, invite code K7Q2/);
    assert.equal(t.copied.length, 0);
    assert.deepEqual(t.app.toasts, []);
  } finally { t.done(); }
});

test('Invite link: a closed share sheet copies nothing; a failed one copies the link', async () => {
  const a = inviteApp({ share: 'AbortError' });
  try {
    await a.app.shareRoomLink();
    assert.equal(a.copied.length, 0);
    assert.deepEqual(a.app.toasts, []);
  } finally { a.done(); }
  const b = inviteApp({ share: 'NotAllowedError' });
  try {
    await b.app.shareRoomLink();
    assert.deepEqual(b.copied, [b.shared[0].url], 'the link, not the message');
    assert.deepEqual(b.app.toasts, ['Invite link copied!']);
  } finally { b.done(); }
});

test('Invite link: no share sheet and a clipboard that refuses: the link is shown', async () => {
  const t = inviteApp({ clipboard: 'refused' });
  try {
    await t.app.shareRoomLink();
    assert.equal(t.app.toasts.length, 1);
    assert.match(t.app.toasts[0], /^Link: \S*POOL\S*K7Q2/);
  } finally { t.done(); }
});
