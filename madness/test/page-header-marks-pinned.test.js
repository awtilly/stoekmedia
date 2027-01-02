const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The strip at the top of every page of a pool, read from what the real render() draws: the room code (or the
 * app's name in the pool kept on the phone), my name or the number of players, LIVE while a game is on, Offline
 * without a connection, the "Your pick" bar on the other pages while it is my pick, and the five tabs with the
 * open one marked. */
let pagesLoaded = false, pagesRender = null; // the harness puts a counting stand-in in place of render(): keep the real one
function draw(setup) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
    pagesRender = globalThis.render;
  }
  const kept = { repositionInstallBanner: app.repositionInstallBanner, showNotificationPrompt: app.showNotificationPrompt };
  const PAGES = { draft: 'renderDraft', bracket: 'renderBracket', leaderboard: 'renderLeaderboard', live: 'renderLive', settings: 'renderSettings' };
  const drawn = []; // the pages themselves have their own test files: here each is a stand-in that notes it was asked
  for (const [phase, fn] of Object.entries(PAGES)) { kept[fn] = globalThis[fn]; globalThis[fn] = (c) => { drawn.push([phase, c]); }; }
  app.repositionInstallBanner = () => {}; // js/90-boot.js
  app.showNotificationPrompt = () => {};  // js/90-boot.js
  app.isOnline = true;                    // js/30-state.js
  app.roomId = 'POOL2';
  app.localStorage.setItem('mm4_me_POOL2', 'p1');
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [] }, { id: 'p2', name: 'Bo', teamIds: [] }];
  app.S.teams = [];
  app.S.phase = 'leaderboard';
  app.S.ds = { order: ['p1', 'p2', 'p2', 'p1'], cp: 1, started: true, complete: false, timerDuration: 0, pickDeadline: null, timerPaused: false, pausedRemaining: null };
  vm.runInThisContext('liveScores = []; liveLastRefresh = 0;');
  const writes = [];
  const els = {};
  const page = { set innerHTML(v) { writes.push(String(v)); }, get innerHTML() { return writes[writes.length - 1] || ''; } };
  app.document = {
    addEventListener() {}, activeElement: null, querySelector() { return null; }, querySelectorAll() { return []; },
    getElementById: (id) => id === 'app' ? page : (els[id] = els[id] || { innerHTML: '', textContent: '', className: '', style: {} }),
  };
  try {
    if (setup) setup(app);
    pagesRender();
  } finally {
    vm.runInThisContext('adminUnlocked = false; liveScores = []; liveLastRefresh = 0;');
    if (typeof app.stopDraftClock === 'function') app.stopDraftClock();
    for (const k of Object.keys(kept)) globalThis[k] = kept[k];
  }
  assert.equal(writes.length, 1, 'the page is drawn once: ' + String(writes[writes.length - 1]).slice(0, 300));
  const html = writes[0];
  const m = html.match(/^\s*<div class="header( turn)?">\s*<button class="settings-gear" onclick="goHome\(\)" title="Back to Lobby"><svg [^>]*>.*?<\/svg><\/button>\s*<div class="header-sub">(.*?)<\/div>\s*<button class="settings-gear" onclick="openSettings\(\)" title="Settings"><svg [^>]*>.*?<\/svg><\/button>\s*<\/div>\s*(<button class="turnbar" onclick="navigate\('draft'\)"><b>Your pick<span class="js-turn-timer"><\/span><\/b><span>Go to draft →<\/span><\/button>)?\s*<nav class="top-nav">(.*?)<\/nav>\s*<div class="content-scroll">\s*<div id="c"><\/div>\s*<\/div>\s*<nav class="bottom-nav">/s);
  assert.ok(m, 'Home, the line, Settings, then the bar, the tabs and the page: ' + html.slice(0, 200));
  const tabs = [...m[4].matchAll(/<button class="([^"]*)" onclick="([^"]*)">([^<]*)<\/button>/g)];
  assert.equal(tabs.map(t => t[0]).join(''), m[4].replace(/\s+(?=<)|(?<=>)\s+/g, ''), 'nothing among the tabs but their buttons');
  return { html, drawn: drawn.map(d => [d[0], d[1] === els.c]), turn: m[1] !== undefined, sub: m[2], bar: m[3] !== undefined, tabs: tabs.map(t => ({ active: t[1], does: t[2], label: t[3] })) };
}
const BADGE = '<span class="room-badge" onclick="shareRoomLink()" title="Share room link">POOL2</span>';
const LIVE = '<span class="live-tag">LIVE</span>';
const OFFLINE = ' <span class="offline-badge">Offline</span>';
const liveGame = state => () => { globalThis.__headerGames = [{ id: 'g1', state }]; vm.runInThisContext('liveScores = globalThis.__headerGames; liveLastRefresh = Date.now();'); };

test('in a room: the room code as a button that shares the link, then my name', () => {
  assert.equal(draw().sub, BADGE + ' · Ann');
  assert.equal(draw(app => { app.localStorage.setItem('mm4_me_POOL2', 'p2'); }).sub, BADGE + ' · Bo');
});

test('my name is written out safely', () => {
  const { sub } = draw(app => { app.S.players[0].name = 'A<b>&"n'; });
  assert.equal(sub, BADGE + ' · ' + globalThis.escapeHtml('A<b>&"n'));
  assert.notEqual(globalThis.escapeHtml('A<b>&"n'), 'A<b>&"n');
});

test('the pool kept on the phone: the name of the app instead of a room code, and the number of players', () => {
  const offline = n => draw(app => { app.roomId = null; app.S.players = app.S.players.slice(0, n); app.S.ds = { order: [], cp: 0, started: false, complete: false }; }).sub;
  const name = '<b>' + globalThis.escapeHtml(vm.runInThisContext('APP_NAME')) + '</b>';
  assert.equal(offline(2), name + ' · 2 players');
  assert.equal(offline(1), name + ' · 1 player');
  assert.equal(offline(0), name + ' · 0 players');
});

test('a commissioner who has no name in the room sees the number of players', () => {
  const sub = n => draw(app => { app.localStorage.removeItem('mm4_me_POOL2'); vm.runInThisContext('adminUnlocked = true'); app.S.players = app.S.players.slice(0, n); app.S.ds.order = app.S.ds.order.filter(id => app.S.players.some(p => p.id === id)); }).sub;
  assert.equal(sub(2), BADGE + ' · 2 players');
  assert.equal(sub(1), BADGE + ' · 1 player');
  // a name kept on the phone for a player who is no longer in the room counts as no name
  assert.equal(draw(app => { app.localStorage.setItem('mm4_me_POOL2', 'gone'); vm.runInThisContext('adminUnlocked = true'); }).sub, BADGE + ' · 2 players');
});

test('LIVE stands after the name only while a game is on', () => {
  assert.equal(draw(liveGame('in')).sub, BADGE + ' · Ann' + LIVE);
  assert.equal(draw(liveGame('pre')).sub, BADGE + ' · Ann');
  assert.equal(draw(liveGame('post')).sub, BADGE + ' · Ann');
  assert.equal(draw(() => { globalThis.__headerGames = [{ id: 'g1', state: 'post' }, { id: 'g2', state: 'in' }]; vm.runInThisContext('liveScores = globalThis.__headerGames; liveLastRefresh = Date.now();'); }).sub, BADGE + ' · Ann' + LIVE);
});

test('Offline stands last, only without a connection', () => {
  assert.equal(draw(app => { app.isOnline = false; }).sub, BADGE + ' · Ann' + OFFLINE);
  assert.equal(draw(app => { app.isOnline = false; liveGame('in')(); }).sub, BADGE + ' · Ann' + LIVE + OFFLINE);
  assert.doesNotMatch(draw().html, /offline-badge/);
});

test('my pick: the strip is marked on every page, the "Your pick" bar shows on every page but the draft', () => {
  const at = (phase, cp) => { const d = draw(app => { app.S.phase = phase; app.S.ds.cp = cp; }); return [d.turn, d.bar]; };
  for (const phase of ['bracket', 'leaderboard', 'live', 'settings']) {
    assert.deepEqual(at(phase, 0), [true, true], phase);
    assert.deepEqual(at(phase, 1), [false, false], phase + ', Bo on the clock');
  }
  assert.deepEqual(at('draft', 0), [true, false]);
  assert.deepEqual(at('draft', 1), [false, false]);
  assert.deepEqual(at('bracket', 3), [true, true], 'my second pick');
  // no draft running, or the draft over: nobody's pick
  const d = draw(app => { app.S.ds.cp = 0; app.S.ds.complete = true; });
  assert.deepEqual([d.turn, d.bar], [false, false]);
  const e = draw(app => { app.S.ds.cp = 0; app.S.ds.started = false; });
  assert.deepEqual([e.turn, e.bar], [false, false]);
});

test('five tabs in a fixed order, each opens its own page, the open one marked and only that one', () => {
  const want = [['draft', "navigate('draft')", 'Draft'], ['bracket', "navigate('bracket')", 'Bracket'], ['leaderboard', "navigate('leaderboard')", 'Standings'], ['live', "navigate('live')", 'Scores'], ['settings', 'openSettings()', 'Settings']];
  for (const [phase] of want) {
    const { tabs } = draw(app => { app.S.phase = phase; });
    assert.deepEqual(tabs.map(t => [t.does, t.label]), want.map(w => [w[1], w[2]]), phase);
    assert.deepEqual(tabs.map(t => t.active), want.map(w => (w[0] === phase ? 'active' : '')), phase);
  }
});

test('under the tabs the open page is drawn, once, into its own box, and no other page', () => {
  for (const phase of ['draft', 'bracket', 'leaderboard', 'live', 'settings']) {
    assert.deepEqual(draw(app => { app.S.phase = phase; }).drawn, [[phase, true]], phase);
  }
});

test('the first tab says "Draft" until the draft is over, then "My Teams"', () => {
  assert.equal(draw().tabs[0].label, 'Draft');
  assert.equal(draw(app => { app.S.ds.complete = true; }).tabs[0].label, 'My Teams');
  assert.equal(draw(app => { app.S.ds = { order: [], cp: 0, started: false, complete: false }; }).tabs[0].label, 'Draft');
});

test('an old pool on the "setup" or "teams" page opens on the draft page, and that is kept', () => {
  for (const old of ['setup', 'teams']) {
    let saves = 0;
    const d = draw(app => { app.S.phase = old; app.saveState = () => { saves++; }; });
    assert.deepEqual(d.tabs.map(t => t.active), ['active', '', '', '', ''], old);
    assert.equal(globalThis.S.phase, 'draft', old);
    assert.equal(saves, 1, old);
  }
  let saves = 0;
  draw(app => { app.S.phase = 'bracket'; app.saveState = () => { saves++; }; });
  assert.equal(saves, 0, 'a page of today is not saved by drawing it');
});
