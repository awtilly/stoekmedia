// The small helpers at the top of js/80-pages.js, navigate(), and the Settings actions at its end (year,
// scoring, presets, players, teams). Most of their lines could be changed without any test noticing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

let pagesLoaded = false;
function pagesApp(overrides) {
  const app = createApp(overrides);
  app.window = { addEventListener() {} };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  return app;
}
// a page with the given form boxes; anything else is "not on the page"
function form(app, values) {
  const els = {};
  for (const k of Object.keys(values)) els[k] = { value: values[k], focus() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: id => els[id] || null };
  return els;
}
const refuseAdmin = app => { app.requireAdmin = async () => false; };

test('isMyDraftTurn is true only for the player whose pick it is, in a running draft', () => {
  const app = pagesApp();
  app.roomId = 'ROOMA';
  app.localStorage.setItem('mm4_me_ROOMA', 'p2');
  app.S.ds = { order: ['p1', 'p2'], cp: 1, started: true, complete: false };
  assert.equal(app.isMyDraftTurn(), true);
  app.S.ds.cp = 0;
  assert.equal(app.isMyDraftTurn(), false, 'somebody else is on the clock');
  app.S.ds = { order: ['p1', 'p2'], cp: 1, started: false, complete: false };
  assert.equal(app.isMyDraftTurn(), false, 'not started');
  app.S.ds = { order: ['p1', 'p2'], cp: 1, started: true, complete: true };
  assert.equal(app.isMyDraftTurn(), false, 'finished');
  app.S.ds = null;
  assert.equal(app.isMyDraftTurn(), false, 'no draft at all gives false, not null');
  app.S.ds = { order: ['p1', 'p2'], cp: 1, started: true, complete: false };
  app.localStorage.removeItem('mm4_me_ROOMA');
  assert.equal(app.isMyDraftTurn(), false, 'this phone has not claimed a name');
});

test('fmtClock writes minutes and two-digit seconds', () => {
  const app = pagesApp();
  assert.equal(app.fmtClock(0), '0:00');
  assert.equal(app.fmtClock(9), '0:09');
  assert.equal(app.fmtClock(59), '0:59');
  assert.equal(app.fmtClock(60), '1:00');
  assert.equal(app.fmtClock(125), '2:05');
});

test('medalHTML: a medal for the first three once anybody has points, a plain number otherwise', () => {
  const app = pagesApp();
  assert.equal(app.medalHTML(1, 5), '<span class="medal m1">1</span>');
  assert.equal(app.medalHTML(3, 1), '<span class="medal m3">3</span>');
  assert.equal(app.medalHTML(4, 9), '<span class="rank-num">4</span>');
  assert.equal(app.medalHTML(1, 0), '<span class="rank-num">1</span>');
});

test('the short round names', () => {
  pagesApp();
  assert.deepEqual({ ...vm.runInThisContext('ROUND_SHORT') }, { 1: 'R64', 2: 'R32', 3: 'S16', 4: 'E8', 5: 'F4', 6: 'CH' });
});

function navApp(phase) {
  const app = pagesApp({ phase });
  const seen = [];
  app.stopLiveRefresh = () => seen.push('stop');
  app.releaseWakeLock = () => {}; // the screen lock is asked for in another place in the staged fixes: not looked at here
  app.startLiveRefresh = () => seen.push('start');
  app.requestWakeLock = () => {};
  const page = { classes: [], classList: { remove(c) { page.classes.push('-' + c); }, add(c) { page.classes.push('+' + c); } }, offsetWidth: 1 };
  const scroll = { scrollTop: 240 };
  app.document = { addEventListener() {}, getElementById: id => (id === 'c' ? page : null), querySelector: s => (s === '.content-scroll' ? scroll : null) };
  app.requestAnimationFrame = fn => fn();
  return { app, seen, page, scroll };
}

test('navigate away from Scores stops the score updates; the new page starts at the top', () => {
  const { app, seen, page, scroll } = navApp('live');
  app.navigate('draft');
  assert.deepEqual(seen, ['stop']);
  assert.equal(app.S.phase, 'draft');
  assert.equal(app.__calls.saveState, 1);
  assert.equal(app.__calls.render, 1);
  assert.deepEqual(page.classes, ['-page-enter', '+page-enter']);
  assert.equal(scroll.scrollTop, 0);
});

test('navigate to Scores starts the score updates; between two other tabs neither starts nor stops', () => {
  const a = navApp('draft');
  a.app.navigate('live');
  assert.deepEqual(a.seen, ['start']);
  assert.equal(a.app.S.phase, 'live');
  const b = navApp('draft');
  b.app.navigate('bracket');
  assert.deepEqual(b.seen, []);
  const c = navApp('live');
  c.app.navigate('live');
  assert.deepEqual(c.seen, ['start'], 'Scores tapped again: nothing is stopped');
});

test('changeYear stores a number, and falls back to this tournament year for an empty box', async () => {
  const app = pagesApp();
  await app.changeYear('2028');
  assert.equal(app.S.year, 2028);
  await app.changeYear('');
  assert.equal(app.S.year, app.tournamentYear());
  assert.equal(app.__calls.saveState, 2);
  assert.equal(app.__calls.render, 2);
  refuseAdmin(app);
  await app.changeYear('2031');
  assert.equal(app.S.year, app.tournamentYear(), 'without the admin PIN nothing changes');
  assert.equal(app.__calls.saveState, 2);
});

test('changeScoring stores a number for the round; letters become 0', async () => {
  const app = pagesApp();
  await app.changeScoring(3, '5');
  assert.equal(app.S.rp[3], 5);
  await app.changeScoring(4, 'abc');
  assert.equal(app.S.rp[4], 0);
  assert.equal(app.__calls.saveState, 2);
  refuseAdmin(app);
  await app.changeScoring(1, '9');
  assert.equal(app.S.rp[1], 1, 'without the admin PIN nothing changes');
  assert.equal(app.__calls.saveState, 2);
});

test('toggleUpsetBonus flips the switch, and only for the commissioner', async () => {
  const app = pagesApp();
  assert.equal(app.S.ub, true);
  await app.toggleUpsetBonus();
  assert.equal(app.S.ub, false);
  await app.toggleUpsetBonus();
  assert.equal(app.S.ub, true);
  assert.equal(app.__calls.saveState, 2);
  refuseAdmin(app);
  await app.toggleUpsetBonus();
  assert.equal(app.S.ub, true);
  assert.equal(app.__calls.saveState, 2);
});

test('the four scoring presets', async () => {
  const app = pagesApp();
  const want = {
    doubling: { 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32 },
    linear: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 },
    backLoaded: { 1: 1, 2: 2, 3: 4, 4: 8, 5: 20, 6: 40 },
    flat: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 }
  };
  for (const k of Object.keys(want)) {
    await app.setPreset(k);
    assert.deepEqual({ ...app.S.rp }, want[k], k);
  }
  assert.equal(app.__calls.saveState, 4);
  refuseAdmin(app);
  await app.setPreset('doubling');
  assert.deepEqual({ ...app.S.rp }, want.flat, 'without the admin PIN nothing changes');
});

test('clearAllTeams asks first, and is refused once picks point at the teams', async () => {
  const app = pagesApp();
  const asked = [];
  let answer = false;
  app.appConfirm = async (m, o) => { asked.push([m, o]); return answer; };
  const n = app.S.teams.length;
  assert.ok(n > 0);
  await app.clearAllTeams();
  assert.equal(asked.length, 1);
  assert.equal(asked[0][1].danger, true, 'the question is marked as a dangerous one');
  assert.equal(app.S.teams.length, n, 'answered No: the teams stay');
  assert.equal(app.__calls.saveState, 0);
  answer = true;
  await app.clearAllTeams();
  assert.deepEqual(app.S.teams, []);
  assert.equal(app.__calls.saveState, 1);

  const b = pagesApp();
  b.appConfirm = async () => { asked.push('b'); return true; };
  b.S.players = [{ id: 'a', name: 'Ann', teamIds: ['South-1'] }];
  await b.clearAllTeams();
  assert.equal(b.S.teams.length, n, 'a pick points at a team: refused');
  assert.equal(b.__calls.toasts.length, 1);
  assert.equal(asked.length, 2, 'and the question is not even asked');

  const c = pagesApp();
  c.appConfirm = async () => true;
  refuseAdmin(c);
  await c.clearAllTeams();
  assert.equal(c.S.teams.length, n, 'without the admin PIN nothing changes');
});

test('movePlayer swaps two neighbours and does nothing at either end of the list', async () => {
  const app = pagesApp();
  app.S.players = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), teamIds: [] }));
  const ids = () => app.S.players.map(p => p.id).join('');
  await app.movePlayer(0, -1);
  assert.equal(ids(), 'abc');
  await app.movePlayer(2, 1);
  assert.equal(ids(), 'abc');
  assert.equal(app.__calls.saveState, 0, 'nothing moved, nothing saved');
  await app.movePlayer(0, 1);
  assert.equal(ids(), 'bac');
  await app.movePlayer(2, -1);
  assert.equal(ids(), 'bca');
  await app.movePlayer(1, 1);
  assert.equal(ids(), 'bac', 'the last place can be reached');
  await app.movePlayer(1, -1);
  assert.equal(ids(), 'abc', 'the first place can be reached');
  assert.equal(app.__calls.saveState, 4);
});

test('removePlayer takes exactly that player off, and refuses once the draft has started', async () => {
  const app = pagesApp();
  app.S.players = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), teamIds: [] }));
  await app.removePlayer('b');
  assert.deepEqual(app.S.players.map(p => p.id), ['a', 'c']);
  assert.equal(app.__calls.saveState, 1);
  app.S.ds = { order: ['a', 'c'], cp: 0, started: true, complete: false };
  await app.removePlayer('a');
  assert.deepEqual(app.S.players.map(p => p.id), ['a', 'c']);
  assert.equal(app.__calls.toasts.length, 1);
  assert.equal(app.__calls.saveState, 1);
});

test('addPlayer: an empty box, a taken name (any capitals) and a PIN that is not four digits add nobody', async () => {
  const app = pagesApp();
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }];
  let prompts = 0, pin = '12';
  app.appPrompt = async () => { prompts++; return pin; };
  form(app, { pn: '   ' });
  await app.addPlayer();
  assert.equal(prompts, 0, 'no name: no PIN question');
  assert.equal(app.__calls.toasts.length, 0);
  form(app, { pn: ' aNN ' });
  await app.addPlayer();
  assert.equal(prompts, 0, 'a taken name: no PIN question');
  assert.match(app.__calls.toasts[0], /already taken/);
  form(app, { pn: 'Bob' });
  for (pin of ['12', '12345', 'abcd', '12a4']) await app.addPlayer();
  assert.equal(app.__calls.toasts.length, 5);
  assert.match(app.__calls.toasts[4], /4 digits/);
  assert.equal(app.S.players.length, 1);
  assert.equal(app.__calls.saveState, 0);
});

test('addPlayer: a new name with a four-digit PIN is added with the PIN stored only as a hash', async () => {
  const app = pagesApp();
  app.S.players = [{ id: 'a', name: 'Ann', teamIds: [] }];
  app.appPrompt = async () => ' 4821 ';
  form(app, { pn: '  Bob  ' });
  await app.addPlayer();
  assert.equal(app.S.players.length, 2);
  const bob = app.S.players[1];
  assert.equal(bob.name, 'Bob');
  assert.deepEqual(bob.teamIds, []);
  assert.ok(bob.id && bob.id !== 'a');
  assert.equal(await app.verifyPin('4821', bob.pinHash), true, 'spaces around the PIN do not count');
  assert.equal(await app.verifyPin('4822', bob.pinHash), false);
  assert.doesNotMatch(JSON.stringify(bob), /4821/);
  assert.equal(app.__calls.saveState, 1);
  refuseAdmin(app);
  form(app, { pn: 'Cy' });
  await app.addPlayer();
  assert.equal(app.S.players.length, 2, 'without the admin PIN nobody is added');
});

test('addTeam stores the name without outer spaces and the seed as a number', async () => {
  const app = pagesApp();
  app.S.teams = [];
  form(app, { tn: '   ', ts: '3', tr: 'East' });
  await app.addTeam();
  assert.equal(app.S.teams.length, 0, 'no name: no team');
  assert.equal(app.__calls.saveState, 0);
  form(app, { tn: '  Duke ', ts: '3', tr: 'East' });
  await app.addTeam();
  assert.equal(app.S.teams.length, 1);
  const t = app.S.teams[0];
  assert.deepEqual([t.name, t.seed, t.region], ['Duke', 3, 'East']);
  assert.ok(t.id);
  assert.equal(app.__calls.saveState, 1);
  refuseAdmin(app);
  form(app, { tn: 'Kansas', ts: '4', tr: 'East' });
  await app.addTeam();
  assert.equal(app.S.teams.length, 1, 'without the admin PIN no team is added');
});

test('the pasted team list: seeds 1 to 16 and the four regions in any capitals are taken, the rest is not', async () => {
  const app = pagesApp();
  app.S.teams = [];
  form(app, { bt: ['Duke, 1, East', 'Kansas,16,south', '', 'Low, 0, East', 'High, 17, East', 'Lost, 5, Nowhere', 'Duke, 1, East'].join('\n') });
  await app.parseBulkImport();
  assert.deepEqual(app.S.teams.map(t => [t.name, t.seed, t.region]), [['Duke', 1, 'East'], ['Kansas', 16, 'South']]);
  assert.ok(app.S.teams[0].id && app.S.teams[0].id !== app.S.teams[1].id);
  assert.equal(app.__calls.toasts.length, 1, 'one message about the lines that were not used');
  assert.match(app.__calls.toasts[0], /skipped/);
  assert.equal(app.__calls.saveState, 1);

  const clean = pagesApp();
  clean.S.teams = [];
  // the same name with another seed elsewhere, and a second team in a region, are both new teams
  form(clean, { bt: 'Duke, 1, East\nHouston, 2, Midwest\nDuke, 3, West\nAkron, 4, East\n' });
  await clean.parseBulkImport();
  assert.deepEqual(clean.S.teams.map(t => t.name + ' ' + t.seed + ' ' + t.region), ['Duke 1 East', 'Houston 2 Midwest', 'Duke 3 West', 'Akron 4 East']);
  assert.equal(clean.__calls.toasts.length, 0, 'a list used completely: nothing to say');

  const one = pagesApp();
  one.S.teams = [];
  form(one, { bt: 'Duke, 1, East\nLost, 5, Nowhere' });
  await one.parseBulkImport();
  assert.equal(one.S.teams.length, 1);
  assert.equal(one.__calls.toasts.length, 1, 'a single unused line is said too');

  const shut = pagesApp();
  shut.S.teams = [];
  refuseAdmin(shut);
  form(shut, { bt: 'Duke, 1, East' });
  await shut.parseBulkImport();
  assert.equal(shut.S.teams.length, 0, 'without the admin PIN no team is added');
});

test('the import asks about the tournament year only when the pool is on an older year', async () => {
  const app = pagesApp();
  const thisYear = app.tournamentYear();
  let asked = [], answers = [];
  app.appConfirm = async (m, o) => { asked.push(o.title); return answers.shift() || false; };
  app.S.year = thisYear;
  await app.importFromNCAA();
  assert.deepEqual(asked, ['Replace Teams'], 'this year: only the replace question, answered No');
  asked = [];
  app.S.year = thisYear - 1;
  await app.importFromNCAA();
  assert.deepEqual(asked, ['Update Tournament Year', 'Replace Teams']);
  assert.equal(app.S.year, thisYear - 1, 'answered No: the year stays');
  assert.equal(app.__calls.saveState, 0);
  asked = []; answers = [true];
  await app.importFromNCAA();
  assert.equal(app.S.year, thisYear, 'answered Update: the year moves');
  assert.equal(app.__calls.saveState, 1);
  assert.equal(app.S.teams.length, 64, 'and No to the replace question leaves the teams');
});
