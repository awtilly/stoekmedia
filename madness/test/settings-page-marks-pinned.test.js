const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Settings: the small marks the page works out inside its markup, which no test read from the drawn page.
 * - the Upset Bonus switch is drawn on or off as the pool has it;
 * - the "Preview" line promises points for a 12 seed beating a 5 seed in the first round: the same game is
 *   scored by the app's own scoring here, so the promise and the standings cannot drift apart;
 * - the Draft Clock buttons mark the pool's time limit (no limit when the pool has none set);
 * - the "Admin Access" card is drawn only in a room, and says Locked or Unlocked with the matching button;
 * - the team count, and the import card for a pool with no teams against the re-import buttons for one with teams. */
let pagesLoaded = false;
function settingsApp() {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.requireAdmin = async () => true;
  app.inviteCardHTML = () => '';
  app.render = () => {};
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.renderSettings(c);
  return c.innerHTML;
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const toggle = html => {
  const m = html.match(/<button class="toggle ([^"]*)" onclick="toggleUpsetBonus\(\)">/);
  assert.ok(m, 'the Upset Bonus switch is drawn');
  return m[1];
};
// The Preview line as numbers: { base, upset (null when not shown), total }.
function preview(html) {
  const m = html.match(/<span class="label">Preview<\/span><p[^>]*>(.*?)<\/p>/);
  assert.ok(m, 'the Preview card is drawn');
  const t = text(m[1]);
  const p = t.match(/^12-seed beats 5-seed in R64: Base (\d+)(?: \+ Upset (\d+))? = (\d+) pts$/);
  assert.ok(p, 'the Preview line reads as expected: ' + t);
  return { base: Number(p[1]), upset: p[2] === undefined ? null : Number(p[2]), total: Number(p[3]) };
}
// What the app's own scoring gives the owner of a 12 seed that beat a 5 seed in the first round.
function scoredTwelveOverFive(app) {
  app.S.teams = [{ id: 't12', name: 'Twelve', seed: 12, region: 'South' }, { id: 't5', name: 'Five', seed: 5, region: 'South' }];
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: ['t12'] }];
  app.S.games = [{ id: 'g1', round: 1, t1: 't5', t2: 't12', wid: 't12' }];
  return app.scores()[0].tot;
}
const clockButtons = html => [...html.matchAll(/<button class="preset-btn ([^"]*)" onclick="setDraftClock\((\d+)\)">([^<]*)<\/button>/g)]
  .map(m => ({ seconds: Number(m[2]), active: m[1].trim() === 'active', cls: m[1], label: m[3] }));

test('the Upset Bonus switch is drawn as the pool has it, and a tap turns it over', async () => {
  const app = settingsApp();
  app.S.ub = true;
  assert.equal(toggle(draw(app)), 'on');
  app.S.ub = false;
  assert.equal(toggle(draw(app)), 'off');
  await app.toggleUpsetBonus();
  assert.equal(app.S.ub, true);
  assert.equal(toggle(draw(app)), 'on');
  await app.toggleUpsetBonus();
  assert.equal(app.S.ub, false);
  assert.equal(toggle(draw(app)), 'off');
});

test('Preview with the upset bonus on: base, + 7, and the sum; the app scores that game the same', () => {
  for (const base of [1, 2, 5, 0]) {
    const app = settingsApp();
    app.S.ub = true;
    app.S.rp = { 1: base, 2: 20, 3: 30, 4: 40, 5: 50, 6: 60 };
    const p = preview(draw(app));
    assert.deepEqual(p, { base, upset: 7, total: base + 7 }, 'first-round points ' + base);
    assert.equal(scoredTwelveOverFive(app), p.total, 'the standings give what the Preview promised');
  }
});

test('Preview with the upset bonus off: the base alone; the app scores that game the same', () => {
  for (const base of [1, 3, 0]) {
    const app = settingsApp();
    app.S.ub = false;
    app.S.rp = { 1: base, 2: 20, 3: 30, 4: 40, 5: 50, 6: 60 };
    const p = preview(draw(app));
    assert.deepEqual(p, { base, upset: null, total: base });
    assert.equal(scoredTwelveOverFive(app), p.total);
  }
});

test('Draft Clock: four buttons, the pool\'s time limit is the one marked', async () => {
  const app = settingsApp();
  delete app.S.draftClockDuration; // a pool that never set one
  let b = clockButtons(draw(app));
  assert.deepEqual(b.map(x => [x.seconds, x.label]), [[0, 'No Limit'], [60, '60s'], [90, '90s'], [120, '120s']]);
  for (const x of b) assert.ok(x.cls === 'active' || x.cls === '', 'marked "active" or not at all');
  assert.deepEqual(b.filter(x => x.active).map(x => x.seconds), [0], 'no limit set: "No Limit" is marked');
  for (const seconds of [60, 90, 120, 0]) {
    await app.setDraftClock(seconds);
    assert.equal(app.S.draftClockDuration, seconds);
    b = clockButtons(draw(app));
    assert.deepEqual(b.filter(x => x.active).map(x => x.seconds), [seconds], seconds + ' seconds');
  }
});

test('Draft Clock: a time limit none of the buttons has marks none of them', () => {
  const app = settingsApp();
  app.S.draftClockDuration = 45;
  assert.deepEqual(clockButtons(draw(app)).filter(x => x.active), []);
});

test('Admin Access: not drawn for the pool kept on this phone, drawn in a room', () => {
  const app = settingsApp();
  app.roomId = null;
  assert.doesNotMatch(draw(app), /Admin Access/);
  app.roomId = 'ROOM1';
  try {
    assert.match(draw(app), /<span class="label">Admin Access<\/span>/);
  } finally { app.roomId = null; }
});

test('Admin Access: Locked offers Unlock, Unlocked offers Lock', () => {
  const app = settingsApp();
  const card = () => {
    const html = draw(app);
    const from = html.indexOf('<span class="label">Admin Access</span>'), to = html.indexOf('<span class="label">Draft Clock</span>');
    assert.ok(from >= 0 && to > from, 'the card stands before the Draft Clock card');
    return html.slice(from, to);
  };
  app.roomId = 'ROOM1';
  try {
    let html = card();
    assert.match(text(html), /Locked Enter PIN to make changes\./);
    assert.doesNotMatch(text(html), /Unlocked/);
    assert.match(html, /onclick="requireAdmin\(\)\.then\(ok=>\{if\(ok\)render\(\)\}\)">Unlock<\/button>/);
    assert.doesNotMatch(html, /lockAdmin\(\)/);
    vm.runInThisContext('adminUnlocked = true'); // a top-level let of the app: set where the app reads it
    html = card();
    assert.match(text(html), /Unlocked You can edit players, teams, draft, and scoring\./);
    assert.match(html, /onclick="lockAdmin\(\)">Lock<\/button>/);
    assert.doesNotMatch(html, />Unlock<\/button>/);
  } finally { vm.runInThisContext('adminUnlocked = false'); app.roomId = null; }
});

test('Team Management: the count, the import card with no teams, the re-import buttons with teams', () => {
  const app = settingsApp();
  app.S.teams = [];
  let html = draw(app);
  assert.match(html, /\(0\/64 loaded\)/);
  assert.match(html, /<div class="import-card" onclick="importFromNCAA\(\)" id="ncaa-import">/);
  assert.match(html, new RegExp('Import ' + app.S.year + ' Tournament Teams'));
  assert.doesNotMatch(html, /Re-Import from NCAA\.com/);
  assert.doesNotMatch(html, /checkPlayIns\(\)/);
  app.S.teams = [{ id: 't1', name: 'One', seed: 1, region: 'South' }, { id: 't2', name: 'Two', seed: 2, region: 'East' }, { id: 't3', name: 'Three', seed: 3, region: 'West' }];
  html = draw(app);
  assert.match(html, /\(3\/64 loaded\)/);
  assert.doesNotMatch(html, /class="import-card"/);
  assert.match(html, /onclick="importFromNCAA\(\)">Re-Import from NCAA\.com<\/button>/);
  assert.match(html, /onclick="checkPlayIns\(\)">Check Play-in Results<\/button>/);
});
