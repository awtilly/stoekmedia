const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Lock" takes the stored admin session away, but a second window of the same browser that had the pool open
 * kept its own unlocked mark until it was reloaded (or the four hours ran out): Settings stayed open for editing
 * there. The browser tells every other window of a site when a stored value changes; the app now reads the
 * stored session again when the one for the pool on screen changes. */
function unlockedApp(room) {
  const app = createApp();
  app.roomId = room;
  localStorage.setItem('mm4_admin_' + room, String(Date.now()));
  vm.runInThisContext('adminUnlocked = true');
  return app;
}
const unlocked = () => vm.runInThisContext('adminUnlocked');

test('Lock in another window: this window locks and redraws', () => {
  const app = unlockedApp('ROOM1');
  localStorage.removeItem('mm4_admin_ROOM1'); // what the other window's Lock did
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM1', newValue: null });
  assert.equal(unlocked(), false);
  assert.equal(app.__calls.render, 1);
});

test('the PIN entered in another window: this window unlocks and redraws', () => {
  const app = createApp();
  app.roomId = 'ROOM1';
  vm.runInThisContext('adminUnlocked = false');
  localStorage.setItem('mm4_admin_ROOM1', String(Date.now()));
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM1', newValue: String(Date.now()) });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 1);
});

test('all of the site\'s stored data cleared in another window (no key): this window locks', () => {
  const app = unlockedApp('ROOM1');
  localStorage.clear();
  app.adminSessionChangedElsewhere({ key: null, newValue: null });
  assert.equal(unlocked(), false);
  assert.equal(app.__calls.render, 1);
});

test('another pool locked in another window: nothing changes here, no redraw', () => {
  const app = unlockedApp('ROOM1');
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM2', newValue: null });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 0);
});

test('some other stored value of this pool changes: nothing changes here, no redraw', () => {
  const app = unlockedApp('ROOM1');
  app.adminSessionChangedElsewhere({ key: 'mm4_state_ROOM1', newValue: '{}' });
  app.adminSessionChangedElsewhere({ key: 'mm4_me_ROOM1', newValue: 'p1' });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 0);
});

test('the session renewed in another window while unlocked here: stays unlocked, no redraw', () => {
  const app = unlockedApp('ROOM1');
  localStorage.setItem('mm4_admin_ROOM1', String(Date.now()));
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM1', newValue: String(Date.now()) });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 0);
});

test('no pool open (lobby or the offline pool): the offline pool stays unlocked, no redraw', () => {
  const app = createApp();
  app.roomId = null;
  vm.runInThisContext('adminUnlocked = true'); // startLocal: offline there is no PIN
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM1', newValue: null });
  app.adminSessionChangedElsewhere({ key: null, newValue: null });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 0);
});

test('the page listens for stored-value changes with this function', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '50-auth.js'), 'utf8');
  assert.match(src, /window\.addEventListener\('storage', adminSessionChangedElsewhere\)/);
});

test('unlocked for this page only (the browser refused to store the session): an unrelated stored value does not lock it', () => {
  const app = unlockedApp('ROOM1');
  localStorage.removeItem('mm4_admin_ROOM1'); // nothing was stored; the unlocked mark lives in this page
  app.adminSessionChangedElsewhere({ key: 'mm4_rooms', newValue: '[]' });
  app.adminSessionChangedElsewhere({ key: 'mm4_admin_ROOM2', newValue: null });
  assert.equal(unlocked(), true);
  assert.equal(app.__calls.render, 0);
});
