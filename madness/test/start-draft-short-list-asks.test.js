const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft lobby: "Start Draft" is offered as soon as there is one team per player. A draft has one pick per team
 * loaded when it starts, so in a draft started with fewer than 64 teams the missing ones, added later, are left
 * undrafted unless the draft is reset. The lobby button now asks first when fewer than 64 teams are loaded. */
let pagesLoaded = false;
function lobby(teamCount) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = null;
  app.getMyPlayerId = () => null;
  app.inviteCardHTML = () => '';
  vm.runInThisContext('adminUnlocked = true');
  const seen = { asked: [], started: 0, toasts: [] };
  app.showToast = m => { seen.toasts.push(String(m)); };
  app.S.teams = Array.from({ length: teamCount }, (_, i) => ({ id: 's' + i, name: 'Team ' + i, seed: (i % 16) + 1, region: ['South', 'East', 'Midwest', 'West'][i % 4] }));
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }];
  app.S.ds = { order: [], cp: 0, started: false, complete: false };
  const realStart = app.startDraft;
  app.startDraft = async () => { seen.started++; };
  seen.restore = () => { app.startDraft = realStart; app.roomId = null; };
  return { app, seen };
}

test('the lobby button goes through startDraftAsked', t => {
  const { app, seen } = lobby(60);
  t.after(seen.restore);
  const c = { innerHTML: '' };
  app.renderDraft(c);
  assert.match(c.innerHTML, /<button class="btn btn-primary" onclick="startDraftAsked\(\)"  style=/);
  assert.doesNotMatch(c.innerHTML, /onclick="startDraft\(\)"/);
});

test('64 teams: no question, the draft starts', async t => {
  const { app, seen } = lobby(64);
  t.after(seen.restore);
  app.appConfirm = async m => { seen.asked.push(m); return false; };
  await app.startDraftAsked();
  assert.equal(seen.asked.length, 0);
  assert.equal(seen.started, 1);
});

test('60 teams: the question says how many, Cancel starts nothing', async t => {
  const { app, seen } = lobby(60);
  t.after(seen.restore);
  app.appConfirm = async (m, o) => { seen.asked.push([m, o]); return false; };
  await app.startDraftAsked();
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0][0], 'Only 60 of 64 teams are loaded. The draft will have one pick per team loaded now: a team added later is left undrafted unless you reset the draft. Start with 60 teams?');
  assert.equal(seen.asked[0][1].confirmLabel, 'Start anyway');
  assert.equal(seen.started, 0);
});

test('60 teams, "Start anyway": the draft starts once (a small pool on purpose still works)', async t => {
  const { app, seen } = lobby(60);
  t.after(seen.restore);
  app.appConfirm = async () => true;
  await app.startDraftAsked();
  assert.equal(seen.started, 1);
  assert.deepEqual(seen.toasts, []);
});

test('another pool was opened while the question was on screen: nothing is started there', async t => {
  const { app, seen } = lobby(60);
  t.after(seen.restore);
  app.appConfirm = async () => { app.roomId = 'OTHER2'; return true; };
  await app.startDraftAsked();
  assert.equal(seen.started, 0);
  assert.deepEqual(seen.toasts, ['The draft was not started: you left that pool.']);
});
