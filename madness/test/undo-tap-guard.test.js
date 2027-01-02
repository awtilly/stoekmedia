const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft page: "Undo last pick" takes back one pick per tap and is redrawn in the same place. Where the undo is done
 * at once (the pool kept on this phone), the second tap of a double tap took back a second pick. The button now goes
 * through undoTapped(), which drops a second tap within 400 ms; undoDraft() itself is not changed. */
let pagesLoaded = false;
function draft() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = null; // the pool kept on this phone: an undo is done at once
  app.getMyPlayerId = () => 'p1';
  app.render = () => {};
  app.saveState = () => {};
  app.requireAdmin = async () => true;
  app.showToast = () => {};
  vm.runInThisContext('adminUnlocked = true');
  if (typeof _undoTapAt !== 'undefined') vm.runInThisContext('_undoTapAt = 0');
  app.S.teams = ['t1', 't2', 't3', 't4', 't5', 't6'].map((id, i) => ({ id, name: 'Team ' + i, seed: i + 1, region: 'East' }));
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['t1', 't4'] }, { id: 'p2', name: 'Bo', teamIds: ['t2', 't3'] }];
  app.S.ds = { order: ['p1', 'p2', 'p2', 'p1', 'p1', 'p2'], cp: 4, started: true, complete: false, timerDuration: 0 };
  app.S.fr = 'All'; app.S.fs = 'All';
  const realNow = Date.now;
  const clock = { t: 1e12 };
  Date.now = () => clock.t;
  const restore = () => { Date.now = realNow; };
  return { app, clock, restore };
}
const picks = app => app.S.ds.cp + ':' + app.S.players.map(p => p.teamIds.join('+')).join('|');
const tap = () => (typeof undoTapped === 'function' ? undoTapped : undoDraft)(); // what the button calls

test('the Undo button of a draft in progress goes through undoTapped', t => {
  const { app, restore } = draft();
  t.after(restore);
  const c = { innerHTML: '' };
  app.renderDraft(c);
  assert.match(c.innerHTML, /<button onclick="undoTapped\(\)" >Undo last pick<\/button>/);
  assert.doesNotMatch(c.innerHTML, /onclick="undoDraft\(\)"/);
});

test('a double tap on Undo takes back ONE pick', async t => {
  const { app, clock, restore } = draft();
  t.after(restore);
  assert.equal(picks(app), '4:t1+t4|t2+t3');
  await tap();
  clock.t += 150; // the second tap of a double tap
  await tap();
  assert.equal(picks(app), '3:t1|t2+t3');
});

test('a second tap in the same instant, before the first is through, takes back nothing more', async t => {
  const { app, restore } = draft();
  t.after(restore);
  const a = tap(), b = tap();
  await a; await b;
  assert.equal(picks(app), '3:t1|t2+t3');
});

test('a second tap half a second later is another undo', async t => {
  const { app, clock, restore } = draft();
  t.after(restore);
  await tap();
  clock.t += 500;
  await tap();
  assert.equal(picks(app), '2:t1|t2');
  clock.t += 401;
  await tap();
  assert.equal(picks(app), '1:t1|');
});

test('a dropped tap does not push the moment out: three taps 250 ms apart are two undos', async t => {
  const { app, clock, restore } = draft();
  t.after(restore);
  await tap(); clock.t += 250;
  await tap(); clock.t += 250;
  await tap();
  assert.equal(picks(app), '2:t1|t2');
});

test('undoDraft() itself is not changed: called twice, it takes back two picks', async t => {
  const { app, restore } = draft();
  t.after(restore);
  await app.undoDraft();
  await app.undoDraft();
  assert.equal(picks(app), '2:t1|t2');
});
