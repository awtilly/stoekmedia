const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Two commissioner doors in js/80-pages.js that no test reached (found by listing the lines the whole suite never
 * runs): "New invite code" and the Settings tab. Both ask for the admin PIN first; a new invite code over an
 * existing one also asks whether the old links may stop working. No app code changes with this file. */
let pagesLoaded = false;
function gateApp(adminAnswer, confirmAnswer) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = 'POOL';
  app.adminAsked = 0;
  app.requireAdmin = async () => { app.adminAsked++; return adminAnswer; };
  app.confirms = [];
  app.appConfirm = async text => { app.confirms.push(text); return confirmAnswer; };
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  app.went = [];
  app.navigate = to => { app.went.push(to); };
  app.eval('adminUnlocked = false');
  return app;
}

test('New invite code: nothing changes when the admin check fails', async () => {
  const app = gateApp(false, true);
  app.S.joinKey = 'OLDKEY';
  await app.newInviteCode();
  assert.equal(app.adminAsked, 1);
  assert.equal(app.S.joinKey, 'OLDKEY');
  assert.deepEqual(app.confirms, [], 'not even the question');
  assert.equal(app.__calls.saveState, 0);
});

test('New invite code: over an existing code the commissioner is asked, and "no" keeps the old one', async () => {
  const app = gateApp(true, false);
  app.S.joinKey = 'OLDKEY';
  await app.newInviteCode();
  assert.equal(app.confirms.length, 1);
  assert.equal(app.S.joinKey, 'OLDKEY');
  assert.equal(app.__calls.saveState, 0);
  assert.deepEqual(app.toasts, []);
});

test('New invite code: "yes" replaces the code, saves it and shows the new one', async () => {
  const app = gateApp(true, true);
  app.S.joinKey = 'OLDKEY';
  await app.newInviteCode();
  assert.notEqual(app.S.joinKey, 'OLDKEY');
  assert.ok(app.S.joinKey && app.S.joinKey.length >= 4, 'a code was made');
  assert.equal(app.__calls.saveState, 1);
  assert.deepEqual(app.toasts, ['New invite code: ' + app.S.joinKey]);
});

test('New invite code: a pool without a code gets one with no question', async () => {
  const app = gateApp(true, false);
  app.S.joinKey = '';
  await app.newInviteCode();
  assert.deepEqual(app.confirms, []);
  assert.ok(app.S.joinKey);
  assert.equal(app.__calls.saveState, 1);
});

test('Settings: a locked commissioner is asked for the PIN, and a wrong one does not open the tab', async () => {
  const app = gateApp(false, true);
  await app.openSettings();
  assert.equal(app.adminAsked, 1);
  assert.deepEqual(app.went, []);
});

test('Settings: the right PIN opens the tab; already unlocked, nothing is asked', async () => {
  const app = gateApp(true, true);
  await app.openSettings();
  assert.deepEqual(app.went, ['settings']);
  const open = gateApp(false, true);
  open.eval('adminUnlocked = true');
  await open.openSettings();
  assert.equal(open.adminAsked, 0);
  assert.deepEqual(open.went, ['settings']);
  open.eval('adminUnlocked = false');
});
